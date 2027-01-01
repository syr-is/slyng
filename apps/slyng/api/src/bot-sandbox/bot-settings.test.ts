import { expect, it } from 'vitest';
import { differencesOf, fingerprintOf, forProduction, type BotSettings } from './bot-settings';

const base: BotSettings = {
	profile: { display_name: 'Scorekeeper', description: 'Keeps score', avatar_url: null },
	commands: [{ name: 'score', description: 'Shows it', options: [], direct_messages: true }],
	dashboard: null,
	permissions: '0',
	website: null
};
const website = {
	redirect_uris: [
		'https://bot.example/back',
		'http://localhost:3000/back',
		'http://127.0.0.1:3000/back'
	],
	client_type: 'confidential' as const,
	backchannel_logout_uri: 'https://bot.example/out'
};
const plain = { left_out: {}, problems: {} };

it('leaves addresses on somebody’s own computer behind', () => {
	const { settings, left_out, problems } = forProduction({
		...base,
		website,
		dashboard: { name: 'Scores', url: 'http://localhost:3000', surfaces: ['dm'] }
	});
	expect(settings.website?.redirect_uris).toEqual(['https://bot.example/back']);
	expect(left_out.website).toHaveLength(2);
	expect(problems.website).toBeUndefined();
	expect(problems.dashboard).toBeDefined();

	const [local] = [{ ...website, redirect_uris: ['http://localhost:3000/back'] }];
	expect(forProduction({ ...base, website: local }).problems.website).toBeDefined();
	// An installed program waits there on everyone's computer.
	const program = { ...website, client_type: 'public' as const };
	expect(forProduction({ ...base, website: program }).settings.website?.redirect_uris).toEqual([
		'https://bot.example/back',
		'http://127.0.0.1:3000/back'
	]);
});

it('says only what is different, and what about it', () => {
	expect(differencesOf(base, structuredClone(base), plain)).toEqual([]);
	const option = { type: 'integer' as const, name: 'sides', description: 'How many', min: 2 };
	const then = structuredClone(base);
	then.commands[0].options = [option as never];
	then.permissions = '1';
	const [commands, permissions, ...rest] = differencesOf(base, then, plain);
	expect(rest).toEqual([]);
	expect(commands).toMatchObject({ part: 'commands', now: ['/score: Shows it'] });
	expect(commands.then[1]).toBe('  sides (integer, min 2): How many');
	expect(permissions.then).toHaveLength(1);
	// A change of a single limit is one too.
	const other = structuredClone(then);
	other.commands[0].options = [{ ...option, min: 3 } as never];
	expect(differencesOf(then, other, plain)).toHaveLength(1);
});

it('has another fingerprint once anything changes', () => {
	const print = (now: BotSettings) => fingerprintOf(['did:a', base], ['did:b', now]);
	expect(print(base)).toBe(print(structuredClone(base)));
	expect(print({ ...base, permissions: '8' })).not.toBe(print(base));
	expect(print({ ...base, website })).not.toBe(print(base));
});
