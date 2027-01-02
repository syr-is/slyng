import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { signUp, type Person } from '../lib/people';
import { sql } from '../lib/server';

const enc = encodeURIComponent;
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const mark = () => randomBytes(4).toString('hex');

interface Made {
	did: string;
	local_id: string;
}
const write = async (who: Person, content: string, more: object = {}): Promise<Made> => {
	const made = await who.ok('POST', '/posts', {
		type: 'blog',
		content_type: 'markdown',
		content,
		visibility: 'public',
		status: 'completed',
		...more
	});
	return made.data ?? made;
};
const at = (post: Made) => `${enc(post.did)}/${enc(post.local_id)}`;
const idsOf = async (who: Person, path: string) =>
	((await who.ok('GET', path)).items as Made[]).map((post) => post.local_id);

test('someone new follows a suggested person and sees their next post', async ({ browser }) => {
	const [ann, teo] = await Promise.all([signUp('Ann'), signUp('Teo')]);
	const word = mark();
	await write(ann, `The first one ${word}`);

	const page = await teo.open(browser, '/home', phone);
	const people = page.getByRole('region', { name: 'People to follow' });
	await expect(people.getByText("You don't follow anyone yet")).toBeVisible();
	const card = people.getByRole('listitem').filter({ hasText: ann.username });
	await card.getByRole('button', { name: 'Follow' }).click();
	const posts = page.getByRole('region', { name: 'Posts' });
	await expect(posts.getByText(`The first one ${word}`)).toBeVisible();

	await write(ann, `The second one ${word}`);
	const fresh = posts.getByRole('button', { name: '1 new post' });
	await expect(fresh).toBeVisible();
	await expect(posts.getByText(`The second one ${word}`)).toHaveCount(0);
	await fresh.click();
	await expect(posts.getByRole('article').first()).toContainText(`The second one ${word}`);
	await page.screenshot({ path: test.info().outputPath('phone.png') });
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	expect(overflow).toBeLessThanOrEqual(0);
});

test('a short post with a hashtag shows at once, and on the page of the hashtag', async ({
	browser
}) => {
	const ann = await signUp('Ann');
	const tag = `tea${mark()}`;
	const page = await ann.open(browser, '/home');
	const box = page.getByRole('textbox', { name: 'Your post' });
	await box.fill('x'.repeat(281));
	await expect(page.getByRole('button', { name: 'Post', exact: true })).toBeDisabled();
	await box.fill(`Water is on #${tag}\nand more`);
	await page.getByRole('button', { name: 'Post', exact: true }).click();
	const posts = page.getByRole('region', { name: 'Posts' });
	await expect(posts.getByText('Water is on')).toBeVisible();
	await expect(box).toHaveValue('');

	await posts.getByRole('link', { name: `#${tag}` }).click();
	await expect(page).toHaveURL(new RegExp(`/tags/${tag}$`));
	await expect(page.getByRole('heading', { name: `#${tag}` })).toBeVisible();
	await expect(posts.getByText('Water is on')).toBeVisible();
	await page.screenshot({ path: test.info().outputPath('tag.png') });

	// Deleting it takes it away here too.
	const [id] = await idsOf(ann, `/tags/${tag}`);
	await ann.ok('DELETE', `/posts/${enc(ann.did)}/${enc(id)}`);
	await expect(page.getByText('No posts with this hashtag')).toBeVisible();
});

test('a mention in a post arrives in the inbox', async ({ browser }) => {
	const [ann, teo] = await Promise.all([signUp('Ann'), signUp('Teo')]);
	const inbox = await teo.open(browser, '/channels/@me/inbox');
	await expect(inbox.getByText('No mentions')).toBeVisible();

	const page = await ann.open(browser, '/home');
	const box = page.getByRole('textbox', { name: 'Your post' });
	await box.pressSequentially(`Thanks @${teo.username}`);
	await expect(page.getByRole('option', { name: new RegExp(teo.username) })).toBeVisible();
	await box.press('Enter');
	await expect(box).toHaveValue('Thanks @Teo ');
	await box.pressSequentially('for the tea');
	await box.press('ControlOrMeta+Enter');
	await expect(page.getByRole('region', { name: 'Posts' }).getByText('@Teo')).toBeVisible();

	const entry = inbox.getByRole('link', { name: /Ann.*in a post/ });
	await expect(entry).toContainText('Thanks @Teo for the tea');
	// Editing doesn't tell Teo again.
	const [id] = await idsOf(ann, '/feed');
	const { post } = (await teo.ok('GET', '/posts/mentions')).items[0];
	await ann.ok('PATCH', `/posts/${enc(ann.did)}/${enc(id)}`, { content: `${post.content}!` });
	await expect(entry).toContainText('tea!');
	expect((await teo.ok('GET', '/posts/mentions')).items).toHaveLength(1);
	await entry.click();
	await expect(inbox).toHaveURL(/\/p\//);
	await expect(inbox.getByText('for the tea!')).toBeVisible();
});

test('only public posts are in feeds, and none of someone who is blocked', async () => {
	const [ann, teo] = await Promise.all([signUp('Ann'), signUp('Teo')]);
	const tag = `t${mark()}`;
	await teo.ok('POST', '/follows', { followed_did: ann.did });
	const shown = await write(ann, `one #${tag}`);
	const mentioning = `#${tag} [@Teo](http://localhost/u/${enc(teo.did)})`;
	await write(ann, mentioning, { visibility: 'private' });
	await write(ann, mentioning, { status: 'draft' });

	const lists = ['/feed', '/feed/explore', `/tags/${tag}`];
	const seen = async () =>
		(await Promise.all(lists.map((path) => idsOf(teo, path)))).map(
			(ids) => ids.filter((id) => id === shown.local_id).length
		);
	expect(await seen()).toEqual([1, 1, 1]);
	expect(await idsOf(teo, `/tags/${tag}`)).toEqual([shown.local_id]);
	expect(await idsOf(ann, `/tags/${tag}`)).toEqual([shown.local_id]);
	expect((await teo.ok('GET', '/posts/mentions')).items).toEqual([]);

	const path = `/posts/${at(shown)}`;
	await ann.ok('PATCH', path, { visibility: 'private' });
	expect(await seen()).toEqual([0, 0, 0]);
	expect((await teo.call('GET', `/feed/posts/${at(shown)}`)).status).toBe(404);
	await ann.ok('PATCH', path, { visibility: 'public' });
	expect(await seen()).toEqual([1, 1, 1]);
	await ann.ok('POST', '/users/@me/blocklist', { user_id: teo.did });
	expect(await seen()).toEqual([0, 0, 0]);
});

test('someone reports a post and an admin hides it', async ({ browser }) => {
	const [ann, teo, admin] = await Promise.all([signUp('Ann'), signUp('Teo'), signUp('Ada')]);
	await sql(`UPDATE local_account SET role = 'ADMIN' WHERE did = '${admin.did}'`);
	const tag = `t${mark()}`;
	const text = `Cheap watches ${tag}`;
	const post = await write(ann, `${text} #${tag}`);

	const his = await teo.open(browser, `/tags/${tag}`);
	await his.getByRole('button', { name: 'More about this post' }).click();
	await expect(his.getByRole('menuitem', { name: 'Hide from everyone' })).toHaveCount(0);
	await his.getByRole('menuitem', { name: 'Report' }).click();
	await his.getByLabel('Anything they should know?').fill('It is an advert');
	await his.getByRole('button', { name: 'Send report' }).click();
	await expect(his.getByText('The admins of this site will look at it')).toBeVisible();

	const again = { kind: 'post', did: post.did, id: post.local_id, reason: 'spam' };
	expect((await teo.call('POST', '/site-reports', again)).status).toBe(409);
	expect((await teo.call('GET', '/site-reports')).status).toBe(403);
	expect((await teo.call('POST', `/posts/${at(post)}/hidden`)).status).toBe(403);

	const page = await admin.open(browser, '/settings');
	await page.getByRole('button', { name: 'Instance', exact: true }).click();
	const row = page.getByRole('row').filter({ hasText: text });
	await expect(row).toContainText('It is an advert');
	await row.getByRole('button', { name: 'Hide post' }).click();
	await expect(row).toContainText('The post is hidden.');
	// It goes from open pages, and from other sites.
	await expect(his.getByText('No posts with this hashtag')).toBeVisible();
	expect((await teo.call('GET', `/public/posts/${at(post)}`)).status).toBe(404);
	await row.getByRole('button', { name: 'Resolve' }).click();
	await expect(row).toContainText('Resolved');

	await row.getByRole('button', { name: 'Show post again' }).click();
	await expect(his.getByText(text)).toBeVisible();
});

test('every list is newest first, and goes on where the last page ended', async () => {
	const [ann, teo] = await Promise.all([signUp('Ann'), signUp('Teo')]);
	const tag = `order${mark()}`;
	const made: string[] = [];
	for (let i = 0; i < 9; i++) made.unshift((await write(ann, `Number ${i} #${tag}`)).local_id);
	await teo.ok('POST', '/follows', { followed_did: ann.did });
	for (const path of ['/feed', '/feed/explore', `/tags/${tag}`]) {
		const seen: string[] = [];
		let next: string | null = '';
		// Others write here too meanwhile, so Explore has more than these.
		while (next !== null && !made.every((id) => seen.includes(id))) {
			const page: { items: Made[]; next: string | null } = await teo.ok(
				'GET',
				`${path}?limit=4${next && `&cursor=${enc(next)}`}`
			);
			seen.push(...page.items.map((post) => post.local_id));
			next = page.next;
		}
		expect(
			seen.filter((id) => made.includes(id)),
			path
		).toEqual(made);
	}
});

test('an article shows how it begins, and a few words are large', async ({ browser }) => {
	const ann = await signUp('Ann');
	const make = (body: object) =>
		ann.ok('POST', '/posts', {
			type: 'blog',
			content_type: 'markdown',
			visibility: 'public',
			status: 'completed',
			...body
		});
	const text = 'Bring something warm to drink. '.repeat(60);
	await make({ title: 'The early boat', content: `## Before you go\n\n${text}\n\nThe very end.` });
	await make({ content: 'Water is back on' });

	const page = await ann.open(browser, '/home', phone);
	const posts = page.getByRole('region', { name: 'Posts' });
	const size = (text: string) =>
		posts.getByText(text).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
	expect(await size('Water is back on')).toBeGreaterThanOrEqual(20);
	const article = posts.getByRole('article').filter({ hasText: 'The early boat' });
	await expect(article).toContainText('Bring something warm');
	await expect(article).toContainText('1 min read');
	await expect(article).not.toContainText('The very end.');
	await article.getByRole('link', { name: /The early boat/ }).tap();
	await expect(page.getByRole('heading', { name: 'The early boat' })).toBeVisible();
	await expect(page.getByText('The very end.')).toBeVisible();
});
