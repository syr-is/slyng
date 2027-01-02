import { expect, test, type Page } from '@playwright/test';
import { makeServer, signUp, type Person } from '../lib/people';
import { row } from '../lib/ui';

/** A red 2×2 picture. */
const PICTURE = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==',
	'base64'
);
const picture = (name: string) => ({ name, mimeType: 'image/png', buffer: PICTURE });

async function upload(who: Person, channel_id: string, filename: string) {
	const { upload_id, signed_url } = await who.ok('POST', '/uploads/presign', {
		filename,
		mime_type: 'image/png',
		size: PICTURE.length,
		channel_id
	});
	const sent = await fetch(signed_url, {
		method: 'PUT',
		headers: { 'content-type': 'image/png' },
		body: PICTURE
	});
	expect(sent.ok).toBe(true);
	return who.ok('PATCH', `/uploads/${upload_id}/finalize`, {});
}

const viewer = (page: Page) => page.getByRole('dialog');

test('the pictures of a message share one frame, and the viewer has all of them', async ({
	browser
}) => {
	const maren = await signUp('Maren');
	const space = await makeServer(maren);
	const attachments = [];
	for (let i = 1; i <= 10; i++) {
		attachments.push(await upload(maren, space.channels.lounge, `fern-${i}.png`));
	}
	await maren.ok('POST', `/channels/${space.channels.lounge}/messages`, {
		content: 'From the hike',
		attachments
	});

	const page = await maren.open(browser, space.url('lounge'));
	const message = row(page, 'From the hike');
	const tiles = message.getByRole('button', { name: /^Show picture/ });
	await expect(tiles).toHaveCount(10);
	for (const tile of await tiles.all()) {
		const { width, height } = (await tile.boundingBox())!;
		expect(Math.min(width, height)).toBeGreaterThan(44);
	}

	await tiles.nth(1).click();
	await expect(viewer(page)).toContainText('Maren');
	await expect(viewer(page)).toContainText('2 of 10');
	await expect(viewer(page).getByRole('img', { name: 'fern-2.png' })).toBeVisible();
	await page.keyboard.press('ArrowRight');
	await expect(viewer(page)).toContainText('3 of 10');
	await viewer(page).getByRole('button', { name: 'Picture 10' }).click();
	await expect(viewer(page).getByRole('img', { name: 'fern-10.png' })).toBeVisible();
	await expect(viewer(page).getByRole('button', { name: 'Next' })).toHaveCount(0);

	const download = page.waitForEvent('download');
	await viewer(page).getByRole('button', { name: 'Download' }).click();
	expect((await download).suggestedFilename()).toBe('fern-10.png');
	await viewer(page).getByRole('button', { name: 'Zoom in' }).click();
	await expect(viewer(page).getByRole('button', { name: 'Zoom out' })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(viewer(page)).toHaveCount(0);
});

test('switching between blog and media loses nothing', async ({ browser }) => {
	const maren = await signUp('Maren');
	const page = await maren.open(browser, '/posts/new');
	const text = page.locator('.ProseMirror');
	await text.click();
	await page.keyboard.type('Ferns everywhere');

	await page.getByRole('button', { name: 'Media', exact: true }).click();
	const caption = page.getByRole('textbox', { name: 'Caption' });
	await expect(caption).toHaveValue('Ferns everywhere');
	await page.getByRole('button', { name: 'Blog', exact: true }).click();
	await expect(text).toHaveText('Ferns everywhere');
	await expect(page.getByRole('textbox', { name: 'Short description' })).toHaveValue('');

	await page.getByRole('button', { name: 'Media', exact: true }).click();
	await page
		.getByLabel('Pictures and videos')
		.locator('input[type=file]')
		.setInputFiles([picture('a.png'), picture('b.png'), picture('c.png')]);
	await expect(page.getByRole('button', { name: /^Show picture/ })).toHaveCount(3);
	await page.getByRole('button', { name: 'Save draft' }).click();
	await expect(page.getByText('Draft saved.')).toBeVisible();
	await page.getByRole('button', { name: 'Blog', exact: true }).click();
	await expect(text).toHaveText('Ferns everywhere');

	await page.getByRole('button', { name: 'Media', exact: true }).click();
	await expect(page.getByRole('button', { name: /^Show picture/ })).toHaveCount(3);
	await page.getByRole('button', { name: /^Swipe/ }).click();
	await page.getByRole('button', { name: 'Publish' }).click();
	await page.waitForURL('**/p/**');
	await expect(page.getByText('Ferns everywhere')).toBeVisible();
	const swipe = page.getByRole('group', { name: '3 pictures and videos' });
	await expect(swipe).toContainText('1 of 3');
	await swipe.hover();
	await swipe.getByRole('button', { name: 'Next' }).click();
	await expect(swipe).toContainText('2 of 3');
	await page.getByRole('button', { name: 'Show picture 3 of 3 large' }).click();
	await expect(viewer(page)).toContainText('3 of 3');
});

test('pictures inside a blog post open in the viewer, and the feed stays alive', async ({
	browser
}) => {
	const maren = await signUp('Maren');
	const space = await makeServer(maren);
	const files = [];
	for (const name of ['a.png', 'b.png'])
		files.push(await upload(maren, space.channels.lounge, name));
	await maren.ok('POST', '/posts', {
		type: 'blog',
		content_type: 'markdown',
		content: `Ferns\n\n${files.map((file, i) => `![fern ${i + 1}](${file.url})`).join('\n\n')}`,
		visibility: 'public',
		status: 'completed'
	});

	const page = await maren.open(browser, '/home');
	const post = page.getByRole('article', { name: 'Post by Maren' });
	await post.getByRole('button', { name: 'Show large: fern 1' }).click();
	await expect(viewer(page)).toContainText('1 of 2');
	await viewer(page).getByRole('button', { name: 'Next' }).click();
	await expect(viewer(page).getByRole('img', { name: 'fern 2' })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(viewer(page)).toHaveCount(0);

	const like = post.getByRole('button', { name: /^Like/ });
	await like.click();
	await expect(like).toHaveAttribute('aria-pressed', 'true');
});

test('a post says how large its media are, and only its own', async () => {
	const maren = await signUp('Maren');
	const size = { url: 'https://example.com/a.png', width: 800, height: 600 };
	const { data: post } = await maren.ok('POST', '/posts', {
		type: 'media',
		media_urls: [size.url, 'https://example.com/b.png'],
		media_sizes: [size, { ...size, url: 'https://example.com/else.png' }],
		visibility: 'public',
		status: 'completed'
	});
	expect(post.media_sizes).toEqual([size]);
	const at = `/public/posts/${encodeURIComponent(post.did)}/${post.local_id}`;
	expect((await maren.ok('GET', at)).data.media_sizes).toEqual([size]);
	const patch = { media_urls: ['https://example.com/b.png'] };
	const { data: changed } = await maren.ok(
		'PATCH',
		`/posts/${encodeURIComponent(post.did)}/${post.local_id}`,
		patch
	);
	expect(changed.media_sizes ?? []).toEqual([]);
});
