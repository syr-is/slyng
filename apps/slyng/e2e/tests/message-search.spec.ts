import { expect, test } from '@playwright/test';
import { makeServer, say, signUp, type Person } from '../lib/people';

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
