import { expect, test } from '@playwright/test';
import { makeServer, openDm, say, signUp, type Person } from '../lib/people';
import { sql } from '../lib/server';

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
		['m', [russian, street, emoji, hindi, japanese, signs, cafe, marmalade].filter((t) => /m/i.test(t))],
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
const pdf = { ...png, url: 'https://files.example/b.pdf', mime_type: 'application/pdf' };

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
	await sql(`UPDATE message SET kinds = NONE, from_bot = NONE WHERE channel_id IN [${lounge}, ${office}]`);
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
