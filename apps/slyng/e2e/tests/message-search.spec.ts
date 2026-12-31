import { expect, test, type Page } from '@playwright/test';
import { makeServer, openDm, say, signUp, type Person } from '../lib/people';
import { sql } from '../lib/server';
import { row, send } from '../lib/ui';

/** What a search finds, by its text. */
async function found(who: Person, server: string, query: Record<string, string>) {
	const { items } = await who.ok(
		'GET',
		`/servers/${server}/messages/search?${new URLSearchParams(query)}`
	);
	return items.map((m: { content: string }) => m.content);
}

test('text is found by any part of it, in any script', async () => {
	const maren = await signUp('Maren');
	const space = await makeServer(maren);
	const texts = [
		'The Marmalade jar is on the second shelf',
		'Café Olé opens at NINE, ÇA VA?',
		'日本語のメッセージです',
		'हिन्दी में संदेश भेजा',
		'👍🏽 looks great 🎉',
		"a.b, c++ (100%) [ok] \\o/ 'quoted' $q",
		'STRASSE und Straße',
		'Здравствуйте, товарищи'
	];
	for (const text of texts) await say(maren, space.channels.lounge, text);
	const [marmalade, cafe, japanese, hindi, emoji, signs, street, russian] = texts;

	for (const [q, expected] of [
		// Parts of words, wherever they are, and in any case.
		['marmalade', [marmalade]],
		['malad', [marmalade]],
		['LADE JAR', [marmalade]],
		[
			'm',
			[russian, street, emoji, hindi, japanese, signs, cafe, marmalade].filter((t) => /m/i.test(t))
		],
		// Several words have to be next to each other, in that order.
		['second shelf', [marmalade]],
		['shelf second', []],
		['  second shelf ', [marmalade]],
		// Accents count.
		['café', [cafe]],
		['CAFÉ OLÉ', [cafe]],
		['ça va', [cafe]],
		['cafe', []],
		['straße', [street]],
		['strasse', [street]],
		['メッセ', [japanese]],
		['語', [japanese]],
		['न्दी', [hindi]],
		['संदेश', [hindi]],
		['👍🏽', [emoji]],
		['👍', [emoji]],
		['🎉', [emoji]],
		['ТОВАРИЩ', [russian]],
		['a.b, c++', [signs]],
		['100%', [signs]],
		['[ok]', [signs]],
		['\\o/', [signs]],
		["'quoted' $q", [signs]],
		['.*', []]
	] as const) {
		const got = await found(maren, space.id, { q });
		expect(got.sort(), q).toEqual([...expected].sort());
	}
});

const png = {
	url: 'https://files.example/a.png',
	filename: 'a.png',
	mime_type: 'image/png',
	size: 10
};
const pdf = {
	...png,
	url: 'https://files.example/b.pdf',
	filename: 'b.pdf',
	mime_type: 'application/pdf'
};

test('a search can ask for several people, channels and kinds of content', async () => {
	const [maren, priya, teo] = await Promise.all(['Maren', 'Priya', 'Teo'].map((n) => signUp(n)));
	const space = await makeServer(maren, [priya, teo], [{ name: 'lounge' }, { name: 'office' }]);
	const { lounge, office } = space.channels;
	const find = (query: Record<string, string>) => found(maren, space.id, query);
	const post = (channel: string, body: object) =>
		maren.ok('POST', `/channels/${channel}/messages`, body);

	await say(maren, lounge, 'plain');
	await post(lounge, { content: 'picture', attachments: [png] });
	await post(office, { content: 'paper', attachments: [pdf] });
	await say(priya, office, 'see https://nowhere.invalid/page');
	await say(teo, lounge, `hello <@${priya.did}>`);
	await maren.ok('POST', `/channels/${lounge}/polls`, {
		question: 'Tea?',
		options: ['Yes', 'No'],
		multiple: false,
		anonymous: false,
		hours: 1
	});
	const hook = await maren.ok('POST', `/servers/${space.id}/webhooks`, {
		name: 'Deploys',
		channel_id: office
	});
	const hooked = await fetch(hook.url, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ content: 'deployed' })
	});
	expect(hooked.ok).toBe(true);

	const link = 'see https://nowhere.invalid/page';
	const hello = `hello <@${priya.did}>`;
	expect(await find({ sender_id: `${priya.did},${teo.did}` })).toEqual([hello, link]);
	expect(await find({ sender_id: teo.did })).toEqual([hello]);
	expect(await find({ mentions: `${priya.did},${maren.did}` })).toEqual([hello]);
	expect(await find({ channel_id: office })).toEqual(['deployed', link, 'paper']);
	expect(await find({ channel_id: `${office},${lounge}`, has: 'file' })).toEqual([
		'paper',
		'picture'
	]);
	// Any of them, not all.
	expect(await find({ has: 'image,link' })).toEqual([link, 'picture']);
	expect(await find({ has: 'poll' })).toEqual(['Tea?']);
	expect(await find({ author: 'bots' })).toEqual(['deployed']);
	expect(await find({ author: 'people', channel_id: office })).toEqual([link, 'paper']);
	expect((await find({ order: 'oldest' }))[0]).toBe('plain');

	// Noted again when it is edited.
	const [{ id }] = (await maren.ok('GET', `/servers/${space.id}/messages/search?q=plain`)).items;
	await maren.ok('PATCH', `/channels/${lounge}/messages/${id}`, {
		content: 'plain https://nowhere.invalid/x'
	});
	expect(await find({ has: 'link' })).toContain('plain https://nowhere.invalid/x');
	await maren.ok('PATCH', `/channels/${lounge}/messages/${id}`, { content: 'plain' });
	expect(await find({ has: 'link' })).toEqual([link]);

	await maren.ok('POST', `/channels/${lounge}/pins`, { message_id: id });
	expect(await find({ pinned: 'true' })).toEqual(['plain']);

	// Dates include their ends.
	const { created_at } = (await maren.ok('GET', `/channels/${lounge}/messages/${id}`)) as {
		created_at: string;
	};
	expect(await find({ until: created_at })).toEqual(['plain']);
	expect(await find({ since: created_at, order: 'oldest', limit: '1' })).toEqual(['plain']);

	// Messages that nobody has noted this about yet are found all the same.
	await sql(
		`UPDATE message SET kinds = NONE, from_bot = NONE WHERE channel_id IN [${lounge}, ${office}]`
	);
	expect(await find({ has: 'image,poll' })).toEqual(['Tea?', 'picture']);
	expect(await find({ author: 'bots' })).toEqual(['deployed']);
	expect(await find({ author: 'people', q: 'e', channel_id: office })).toEqual([link, 'paper']);
});

test('pages follow each other, whatever is written meanwhile', async () => {
	const maren = await signUp('Maren');
	const space = await makeServer(maren, [], [{ name: 'lounge' }, { name: 'office' }]);
	const { lounge, office } = space.channels;
	const texts = Array.from({ length: 30 }, (_, i) => `note ${i}`);
	for (const [i, text] of texts.entries()) await say(maren, i % 3 ? lounge : office, text);

	for (const order of ['newest', 'oldest']) {
		const seen: string[] = [];
		let cursor = '';
		do {
			const page = await maren.ok(
				'GET',
				`/servers/${space.id}/messages/search?q=note&limit=7&order=${order}&cursor=${cursor}`
			);
			seen.push(...page.items.map((m: { content: string }) => m.content));
			cursor = page.next ?? '';
			if (order === 'newest') await say(maren, lounge, 'another note');
		} while (cursor);
		const expected = order === 'newest' ? [...texts].reverse() : texts;
		expect(seen.filter((text) => text !== 'another note')).toEqual(expected);
	}

	// Apps from before 1.4 count.
	const older = await maren.ok(
		'GET',
		`/servers/${space.id}/messages/search?q=note&limit=7&offset=7&until=2100-01-01`
	);
	expect(older.items).toHaveLength(7);
	expect(older.total).toBeGreaterThan(14);
	expect((await maren.call('GET', `/servers/${space.id}/messages/search?cursor=zz`)).status).toBe(
		400
	);
});

test('a search finds nothing that the person may not see', async () => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo], [{ name: 'lounge' }, { name: 'office' }]);
	const elsewhere = await makeServer(maren);
	const { lounge, office } = space.channels;
	const root = await say(maren, office, 'needle in the office');
	const thread = await maren.ok('POST', `/channels/${office}/threads`, {
		message_id: root.id,
		name: 'Hay'
	});
	await say(maren, thread.id, 'needle in a thread');
	await say(maren, elsewhere.channels.lounge, 'needle elsewhere');
	const gone = await say(maren, lounge, 'needle deleted');
	await maren.ok('DELETE', `/channels/${lounge}/messages/${gone.id}`);
	await say(maren, lounge, 'needle in the open');

	const all = ['needle in the open', 'needle in a thread', 'needle in the office'];
	expect(await found(teo, space.id, { q: 'needle' })).toEqual(all);
	expect(await found(teo, space.id, { q: 'needle', channel_id: thread.id })).toEqual([all[1]]);

	await maren.ok('PUT', `/servers/${space.id}/overrides`, {
		scope_type: 'channel',
		scope_id: office,
		target_type: 'user',
		target_id: teo.did,
		allow: '0',
		deny: '2'
	});
	expect(await found(teo, space.id, { q: 'needle' })).toEqual([all[0]]);
	for (const channel_id of [office, thread.id, elsewhere.channels.lounge, 'user:x']) {
		expect(await found(teo, space.id, { q: 'needle', channel_id })).toEqual([]);
	}
	expect(await found(maren, space.id, { q: 'needle' })).toEqual(all);

	await teo.ok('DELETE', `/servers/${space.id}/members/@me`);
	expect((await teo.call('GET', `/servers/${space.id}/messages/search?q=needle`)).status).toBe(403);
	expect((await teo.call('GET', `/channels/${lounge}/messages/search?q=needle`)).status).toBe(403);
});

test('a conversation is searched by those in it, without what is encrypted', async () => {
	const [maren, priya, teo] = await Promise.all(['Maren', 'Priya', 'Teo'].map((n) => signUp(n)));
	const dm = await openDm(maren, priya);
	await say(maren, dm, 'needle for Priya');
	const search = (who: Person, channel = dm) =>
		who.call('GET', `/channels/${channel}/messages/search?q=needle`);
	for (const who of [maren, priya]) {
		const { body } = await search(who);
		expect(body.items.map((m: { content: string }) => m.content)).toEqual(['needle for Priya']);
	}
	expect((await search(teo)).status).toBe(403);

	// Whatever an encrypted row says in the open, it isn't for the server to look at.
	await sql(`UPDATE message SET encrypted = { id: 'x' } WHERE channel_id = ${dm}`);
	expect((await search(maren)).body.items).toEqual([]);

	// Not before a request is accepted.
	const asked = await teo.ok('POST', '/users/@me/channels', { recipient_id: priya.did });
	await say(teo, asked.id, 'needle from a stranger');
	expect((await search(priya, asked.id)).status).toBe(403);
	expect((await search(teo, asked.id)).body.items).toHaveLength(1);
});

const results = (page: Page, name = 'Results') =>
	page.getByRole('list', { name, exact: true }).getByRole('listitem');
const box = (page: Page) => page.getByRole('combobox', { name: /^Search/ });

async function shot(page: Page, name: string) {
	await page.waitForTimeout(300);
	await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
}

test('results stay beside the chat, and follow what happens to the messages', async ({
	browser
}) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const space = await makeServer(maren, [teo], [{ name: 'lounge' }, { name: 'office' }]);
	const { lounge, office } = space.channels;
	const kettle = await say(maren, lounge, 'the kettle is broken');
	await say(teo, office, 'a new kettle has arrived');
	await say(teo, office, 'nothing about tea');

	const page = await maren.open(browser, space.url('lounge'), { colorScheme: 'dark' });
	await expect(row(page, 'the kettle is broken')).toBeVisible();
	await page.getByRole('button', { name: 'Search messages' }).click();
	await expect(box(page)).toBeFocused();
	await page.keyboard.type('Kettle');
	await expect(results(page)).toHaveText([/a new kettle has arrived/, /the kettle is broken/]);
	await expect(results(page).first()).toContainText('office');
	await shot(page, 'beside');

	// To another channel and back, with the same results.
	await results(page).first().getByRole('button').click();
	await expect(page).toHaveURL(new RegExp(encodeURIComponent(office).replace('%3A', '(:|%3A)')));
	await expect(row(page, 'a new kettle has arrived')).toBeInViewport();
	await expect(results(page)).toHaveCount(2);
	await expect(box(page)).toHaveValue('Kettle');

	// Written, edited into and out of the search, and deleted, wherever that is.
	const later = await say(teo, lounge, 'who took my kettle?');
	await expect(results(page)).toHaveCount(3);
	await expect(results(page).first()).toContainText('who took my kettle?');
	await expect(results(page).first()).toContainText('lounge');
	const edit = (who: Person, id: string, content: string) =>
		who.ok('PATCH', `/channels/${lounge}/messages/${id}`, { content });
	await edit(teo, later.id, 'who took my KETTLE, please?');
	await expect(results(page).first()).toContainText('KETTLE, please?');
	await edit(teo, later.id, 'found it');
	await expect(results(page)).toHaveCount(2);
	await maren.ok('DELETE', `/channels/${lounge}/messages/${kettle.id}`);
	await expect(results(page)).toHaveText([/a new kettle has arrived/]);

	await box(page).press('Escape');
	await expect(box(page)).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Search messages' })).toBeFocused();
});

test('filters are chosen in a window or typed', async ({ browser }) => {
	const [maren, priya, teo] = await Promise.all(['Maren', 'Priya', 'Teo'].map((n) => signUp(n)));
	const space = await makeServer(maren, [priya, teo], [{ name: 'lounge' }, { name: 'office' }]);
	const { lounge, office } = space.channels;
	await say(maren, lounge, 'plain from Maren');
	await priya.ok('POST', `/channels/${lounge}/messages`, {
		content: 'a drawing',
		attachments: [png]
	});
	await teo.ok('POST', `/channels/${office}/messages`, {
		content: 'the manual',
		attachments: [pdf]
	});
	await say(teo, office, 'see https://example.com/drill');

	const page = await maren.open(browser, space.url('lounge'));
	await page.getByRole('button', { name: 'Search messages' }).click();
	await page.getByRole('button', { name: 'Filters', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Filters' });
	await dialog.getByRole('checkbox', { name: 'Picture' }).check();
	await dialog.getByRole('checkbox', { name: 'Link' }).check();
	await shot(page, 'filters');
	await dialog.getByRole('button', { name: 'Show results' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(results(page)).toHaveText([/example\.com/, /a drawing/]);

	// A second person and a channel, typed. The arrow keys and Enter do it all.
	await box(page).click();
	await page.keyboard.type('from:pri');
	await page.keyboard.press('Enter');
	await expect(results(page)).toHaveText([/a drawing/]);
	await page.keyboard.type('from:teo');
	await page.keyboard.press('Enter');
	await expect(results(page)).toHaveCount(2);
	await page.keyboard.type('in:off');
	await page.keyboard.press('Enter');
	await expect(results(page)).toHaveText([/example\.com/]);
	await page.getByRole('button', { name: 'Remove filter: Link' }).click();
	await page.getByRole('button', { name: 'Remove filter: Picture' }).click();
	await expect(results(page)).toHaveCount(2);
	await expect(results(page).last()).toContainText('b.pdf');

	await page.getByRole('combobox', { name: 'Order' }).selectOption('oldest');
	await expect(results(page)).toHaveText([/the manual/, /example\.com/]);
	await page.getByRole('button', { name: 'Filters (3)' }).click();
	await dialog.getByRole('button', { name: 'Clear all' }).click();
	await dialog.getByLabel('Up to this day').fill('2020-01-01');
	await dialog.getByRole('button', { name: 'Show results' }).click();
	await expect(page.getByText('Nothing found').first()).toBeVisible();
});

test('an old message opens in its place, with the way back to now', async ({ browser }) => {
	const maren = await signUp('Maren');
	const space = await makeServer(maren);
	const { lounge } = space.channels;
	const treasure = await say(maren, lounge, 'buried treasure');
	// A message a second, an hour ago, which is quicker than sending them.
	const rows = Array.from(
		{ length: 129 },
		(_, i) =>
			`{ channel_id: ${lounge}, sender_id: '${maren.did}', type: 'text', content: 'filler ${i}.',
			created_at: time::now() - 1h + ${i + 1}s, updated_at: time::now() }`
	);
	await sql(`UPDATE ${lounge} SET created_at = time::now() - 2h;
		UPDATE ${treasure.id} SET created_at = time::now() - 1h;
		INSERT INTO message [${rows.join(',')}]`);
	await say(maren, lounge, 'filler 129.');

	const page = await maren.open(browser, space.url('lounge'));
	await expect(row(page, 'filler 129.')).toBeInViewport();
	await page.getByRole('button', { name: 'Search messages' }).click();
	await page.keyboard.type('filler');
	await expect(results(page)).toHaveCount(25);
	await page.getByRole('button', { name: 'Load more' }).click();
	await expect(results(page)).toHaveCount(50);

	await box(page).fill('treasure');
	await expect(results(page)).toHaveCount(1);
	await results(page).getByRole('button').click();
	await expect(row(page, 'buried treasure')).toBeInViewport();
	await expect(row(page, 'filler 129.')).toHaveCount(0);
	// What is written now doesn't belong right after what is on screen.
	await say(maren, lounge, 'written just now');
	await expect(page.getByText("You're looking at older messages")).toBeVisible();
	await expect(row(page, 'written just now')).toHaveCount(0);

	// Reading on leads there, with nothing left out.
	await expect(async () => {
		await page.locator('[data-message-id]').last().scrollIntoViewIfNeeded();
		await expect(row(page, 'written just now')).toBeInViewport({ timeout: 500 });
	}).toPass({ timeout: 20_000 });
	await expect(page.locator('[data-message-id]')).toHaveCount(132);
	await expect(page.getByText("You're looking at older messages")).toHaveCount(0);

	await page.reload();
	await expect(row(page, 'written just now')).toBeInViewport();
	await page.getByRole('button', { name: 'Search messages' }).click();
	await page.keyboard.type('treasure');
	await results(page).getByRole('button').click();
	await expect(row(page, 'buried treasure')).toBeInViewport();
	await page.getByRole('button', { name: 'Go to newest' }).click();
	await expect(row(page, 'written just now')).toBeInViewport();
});

test('on a phone, results take the whole page and are there again afterwards', async ({
	browser
}) => {
	const maren = await signUp('Maren');
	const space = await makeServer(maren);
	await say(maren, space.channels.lounge, 'a needle in here');
	const page = await maren.open(browser, space.url('lounge'), {
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true
	});
	await page.getByRole('button', { name: 'Search messages' }).tap();
	await box(page).fill('needle');
	await expect(results(page)).toHaveCount(1);
	const panel = page.getByRole('region', { name: 'Search' });
	expect((await panel.boundingBox())!.width).toBe(390);
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
	await shot(page, 'phone');
	await page.getByRole('button', { name: 'Filters', exact: true }).tap();
	await shot(page, 'phone-filters');
	await page.keyboard.press('Escape');
	await expect(panel).toBeVisible();

	await results(page).getByRole('button').tap();
	await expect(panel).toHaveCount(0);
	await expect(row(page, 'a needle in here')).toBeInViewport();
	await page.getByRole('button', { name: 'Search messages' }).tap();
	await expect(results(page)).toHaveCount(1);
});

test("an encrypted conversation is searched on the device, and the server isn't told for what", async ({
	browser
}) => {
	const [maren, teo] = await Promise.all([signUp('Maren'), signUp('Teo')]);
	const dm = await openDm(maren, teo);
	const early = await say(teo, dm, 'a needle in the open');
	const page = await maren.open(browser, `/channels/@me/${dm}`);
	const theirs = await teo.open(browser, `/channels/@me/${dm}`);
	await page.getByRole('button', { name: 'Search this conversation' }).click();
	await page.keyboard.type('needle');
	await expect(results(page)).toHaveText([/a needle in the open/]);

	await expect(theirs.getByRole('button', { name: 'Not encrypted' })).toBeVisible();
	await page.getByRole('button', { name: 'Not encrypted' }).click();
	await page.getByRole('button', { name: 'Turn on encryption' }).click();
	await expect(theirs.getByRole('button', { name: 'Encrypted', exact: true })).toBeVisible();
	await page.keyboard.press('Escape');
	await send(theirs, 'a secret needle');
	await expect(row(page, 'a secret needle')).toBeVisible();

	const both = [/a secret needle/, /Not encrypted\s+a needle in the open/];
	await expect(results(page)).toHaveText(both);
	await expect(results(page).first()).not.toContainText('Not encrypted');
	await shot(page, 'both');

	// The same from the start, without a word of it to the server, and gone when deleted.
	const asked: string[] = [];
	page.on('request', (request) => asked.push(request.url()));
	await box(page).fill('haystack');
	await expect(page.getByText('Nothing found').first()).toBeVisible();
	await box(page).fill('needl');
	await expect(results(page)).toHaveText(both);
	expect(asked.length).toBeGreaterThan(0);
	expect(asked.filter((url) => /search|haystack|needl/.test(url))).toEqual([]);
	await teo.ok('DELETE', `/channels/${dm}/messages/${early.id}`);
	await expect(results(page)).toHaveText([/a secret needle/]);
});
