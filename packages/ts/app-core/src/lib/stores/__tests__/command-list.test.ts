import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandEntry } from '../interactions.svelte';

vi.mock('../ws.svelte', () => ({ onWsEvent: () => () => {} }));
vi.mock('../../idp-fetch', () => ({ idpJson: vi.fn() }));
vi.mock('../profiles.svelte', () => ({ resolveProfile: () => ({}) }));
vi.mock('../perms.svelte', () => ({ getPerms: () => ({}) }));
vi.mock('../auth.svelte', () => ({ getAuth: () => ({ identity: null }) }));
vi.mock('../../encryption/conversation-security.svelte', () => ({ onSecurityChange: () => {} }));

const { botsOf, listCommands, nextBot } = await import('../command-list');
const { countUse, usesBy } = await import('../command-uses');

const entry = (bot_did: string, name: string, more: Partial<CommandEntry> = {}): CommandEntry => ({
	key: `${bot_did} ${name}`,
	name,
	description: '',
	bot_did,
	command_id: `${bot_did} ${name}`,
	options: [],
	...more
});
const RADIO = 'did:radio';
const TOOLS = 'did:tools';
const play = entry(RADIO, 'play');
const stop = entry(RADIO, 'stop');
const ping = entry(TOOLS, 'ping');
const toolsPlay = entry(TOOLS, 'play');
const queue = entry(TOOLS, 'queue clear', { subcommand: 'clear' });
const entries = [play, stop, ping, toolsPlay, queue];

const unused = (_: CommandEntry) => 0;
const shown = (typed: string, bot: string | null = null, uses = unused) =>
	listCommands(entries, typed, bot, uses).matches.map((m) => m.entry.key);

describe('the list of commands', () => {
	it('counts the commands of each bot', () => {
		expect(botsOf(entries)).toEqual([
			{ did: RADIO, count: 2 },
			{ did: TOOLS, count: 3 }
		]);
	});

	it('puts the most used first among all bots, but never before the very name', () => {
		const uses = (e: CommandEntry) => (e === stop ? 5 : e === ping ? 2 : 0);
		expect(shown('', null, uses).slice(0, 2)).toEqual([stop.key, ping.key]);
		expect(shown('p', null, uses)[0]).toBe(ping.key);
		const both = [entry(RADIO, 'pin'), ping];
		expect(listCommands(both, 'pin', null, uses).matches[0].entry.name).toBe('pin');
	});

	it('shows every command of the chosen bot and no other, in the usual order', () => {
		const many = Array.from({ length: 150 }, (_, i) => entry(RADIO, `song${i}`));
		const list = listCommands([...many, ping], '', RADIO, unused);
		expect(list.matches).toHaveLength(150);
		expect(shown('', RADIO, (e) => (e === stop ? 9 : 0))).toEqual([play.key, stop.key]);
	});

	it('leaves the order alone with one bot', () => {
		const { matches } = listCommands([play, stop], '', null, (e) => (e === stop ? 9 : 0));
		expect(matches.map((m) => m.entry)).toEqual([play, stop]);
	});

	it('says which other bots have it when the chosen one does not', () => {
		expect(listCommands(entries, 'pi', RADIO, unused)).toEqual({
			matches: [],
			nothing: 'no-match',
			elsewhere: [TOOLS]
		});
		expect(listCommands(entries, 'zzz', RADIO, unused).elsewhere).toEqual([]);
	});

	it('explains an empty list, but not under an ordinary message', () => {
		const nothing = (typed: string, from = entries) =>
			listCommands(from, typed, null, unused).nothing;
		expect(nothing('', [])).toBe('no-commands');
		expect(nothing('shrug')).toBe('no-match');
		expect(nothing('queue fill')).toBe('no-match');
		for (const text of ['shrug oh well', 'ping you', ' hm', 'shrug ', 'queue up\nnow']) {
			expect(nothing(text)).toBeNull();
			expect(nothing(text, [])).toBeNull();
		}
	});

	it('goes round the bots and "All"', () => {
		const bots = botsOf(entries);
		expect(nextBot(bots, null, 1)).toBe(RADIO);
		expect(nextBot(bots, TOOLS, 1)).toBeNull();
		expect(nextBot(bots, null, -1)).toBe(TOOLS);
		expect(nextBot(bots, 'did:gone', 1)).toBe(RADIO);
	});
});

describe('counting uses', () => {
	let kept: Map<string, string>;
	beforeEach(() => {
		kept = new Map();
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => kept.get(key) ?? null,
			setItem: (key: string, value: string) => void kept.set(key, value)
		});
		return () => vi.unstubAllGlobals();
	});

	it('counts for each person, and for the command rather than its id', () => {
		countUse('did:me', play);
		countUse('did:me', { ...play, command_id: 'new' });
		expect(usesBy('did:me')(play)).toBe(2);
		expect(usesBy('did:me')(toolsPlay)).toBe(0);
		expect(usesBy('did:other')(play)).toBe(0);
		expect(usesBy(undefined)(play)).toBe(0);
	});

	it('forgets the ones not used for longest, and survives broken storage', () => {
		countUse('did:me', play);
		for (let i = 0; i < 199; i++) countUse('did:me', entry(TOOLS, `c${i}`));
		countUse('did:me', play);
		countUse('did:me', stop);
		expect(usesBy('did:me')(play)).toBe(2);
		expect(usesBy('did:me')(entry(TOOLS, 'c0'))).toBe(0);
		kept.set('slyng:command-uses:did:me', '{oops');
		expect(usesBy('did:me')(play)).toBe(0);
	});
});
