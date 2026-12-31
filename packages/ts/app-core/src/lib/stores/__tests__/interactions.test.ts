import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	INTERACTION_LIFE_MS,
	WsOp,
	type AvailableCommand,
	type InteractionInput,
	type ValueOption
} from '@slyng/types';

const handlers = new Map<number, Set<(data: unknown) => void>>();
const emit = (op: number, data: unknown) => handlers.get(op)?.forEach((h) => h(data));
const idpJson = vi.fn();
vi.mock('../ws.svelte', () => ({
	onWsEvent: (op: number, handler: (data: unknown) => void) => {
		handlers.set(op, (handlers.get(op) ?? new Set()).add(handler));
		return () => {};
	}
}));
vi.mock('../../idp-fetch', () => ({ idpJson }));
vi.mock('../profiles.svelte', () => ({ resolveProfile: () => ({}) }));
vi.mock('../perms.svelte', () => ({ getPerms: () => ({}) }));
vi.mock('../auth.svelte', () => ({ getAuth: () => ({ identity: null }) }));
vi.mock('../../encryption/conversation-security.svelte', () => ({ onSecurityChange: () => {} }));

const store = await import('../interactions.svelte');
const { addMessage, getMessages, setCurrentChannel } = await import('../messages.svelte');

const option = (o: Partial<ValueOption>): ValueOption => ({
	type: 'string',
	name: 'song',
	description: 'What to play',
	required: false,
	choices: [],
	autocomplete: false,
	...o
});
const command = (c: Partial<AvailableCommand>): AvailableCommand => ({
	id: 'c1',
	bot_did: 'did:music',
	name: 'play',
	description: 'Play a song',
	options: [],
	direct_messages: true,
	...c
});

describe('commands', () => {
	const entries = store.commandEntries([
		command({ options: [option({ name: 'loud', type: 'boolean' }), option({ required: true })] }),
		command({ id: 'c2', name: 'ping', bot_did: 'did:tools' }),
		command({
			id: 'c3',
			name: 'music',
			options: [
				{ type: 'subcommand', name: 'stop', description: 'Stop', options: [] },
				{ type: 'subcommand', name: 'play', description: 'Play', options: [option({})] }
			]
		})
	]);
	const names = (typed: string) => store.findCommands(entries, typed).map((m) => m.entry.name);

	it('lists subcommands on their own, required options first', () => {
		expect(entries.map((e) => e.name)).toEqual(['play', 'ping', 'music stop', 'music play']);
		expect(entries[0].options.map((o) => o.name)).toEqual(['song', 'loud']);
		expect(entries[3]).toMatchObject({ command_id: 'c3', subcommand: 'play' });
	});

	it('finds by the start of any word and keeps a bot together', () => {
		expect(names('')).toEqual(['music play', 'music stop', 'play', 'ping']);
		expect(names('pl')).toEqual(['play', 'music play']);
		expect(names('Music S')).toEqual(['music stop']);
	});

	it('takes the rest as the first option, and leaves ordinary text alone', () => {
		expect(store.findCommands(entries, 'play Night Bus')).toMatchObject([
			{ entry: { name: 'play' }, rest: 'Night Bus' }
		]);
		for (const text of ['ping you later', ' play', 'shrug', 'usr/bin', 'play\nnow']) {
			expect(names(text)).toEqual([]);
		}
	});

	it('reads options by type and limit', () => {
		const read = (o: Partial<ValueOption>, raw?: string | number | boolean) =>
			store.readOption(option(o), raw);
		expect(read({})).toEqual({});
		expect(read({ required: true }, '  ')).toHaveProperty('error');
		expect(read({ min: 3 }, 'ab')).toHaveProperty('error');
		expect(read({ type: 'integer' }, '7')).toEqual({ value: 7 });
		expect(read({ type: 'integer' }, '7.5')).toHaveProperty('error');
		expect(read({ type: 'number', min: 0, max: 1 }, '0.5')).toEqual({ value: 0.5 });
		expect(read({ type: 'number', max: 1 }, '2')).toHaveProperty('error');
		expect(read({ type: 'number' }, 'loud')).toHaveProperty('error');
		expect(read({ type: 'boolean', required: true }, false)).toEqual({ value: false });
	});
});

describe('answers', () => {
	const press: InteractionInput = {
		type: 'component',
		message_id: 'm1',
		custom_id: 'skip',
		values: []
	};
	const update = (more: object) =>
		emit(WsOp.INTERACTION_UPDATE, { id: 'i1', channel_id: 'ch', ...more });

	beforeEach(() => {
		vi.useFakeTimers();
		idpJson.mockReset().mockResolvedValue({ id: 'i1' });
	});
	afterEach(() => vi.useRealTimers());

	it('settles when the bot answers, even before the server replies', async () => {
		const sent = store.interact('ch', press);
		await vi.advanceTimersByTimeAsync(0);
		update({ status: 'answered' });
		await expect(sent).resolves.toMatchObject({ status: 'answered' });

		idpJson.mockImplementationOnce(async () => {
			update({ status: 'answered' });
			return { id: 'i1' };
		});
		await expect(store.interact('ch', press)).resolves.toMatchObject({ status: 'answered' });
	});

	it('fails when the bot says nothing or the server says it failed', async () => {
		const quiet = expect(store.interact('ch', press)).rejects.toThrow(store.NO_ANSWER);
		await vi.advanceTimersByTimeAsync(10_000);
		await quiet;
		const failed = expect(store.interact('ch', press)).rejects.toThrow(store.NO_ANSWER);
		await vi.advanceTimersByTimeAsync(0);
		update({ status: 'failed' });
		await failed;
	});

	it('follows a command that needs more time, and keeps it when it fails', async () => {
		const [entry] = store.commandEntries([command({ options: [option({})] })]);
		const start = async () => {
			const run = store.runCommand('ch', entry, { song: 'Night Bus' });
			await vi.advanceTimersByTimeAsync(0);
			update({ status: 'deferred' });
			await run;
		};
		const runs = () => store.getInteractions().runsIn('ch');
		await start();
		expect(runs()).toMatchObject([{ failed: false }]);
		emit(WsOp.MESSAGE_CREATE, { id: 'm2', channel_id: 'ch', interaction: { id: 'i1' } });
		expect(runs()).toEqual([]);

		await start();
		await vi.advanceTimersByTimeAsync(INTERACTION_LIFE_MS + 10_000);
		expect(runs()).toMatchObject([{ failed: true, values: { song: 'Night Bus' } }]);
		store.forgetRun('i1');
	});

	it('opens a form only where it was asked for', async () => {
		const answer = { status: 'form', form: { title: 'Report' }, bot_did: 'did:music' };
		update(answer);
		expect(store.getInteractions().form).toBeNull();
		const sent = store.interact('ch', press);
		await vi.advanceTimersByTimeAsync(0);
		update(answer);
		await sent;
		expect(store.getInteractions().form).toMatchObject({ id: 'i1', botDid: 'did:music' });
	});
});

describe('private replies', () => {
	const minute = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
	const message = (id: string, n: number) => ({
		id,
		channel_id: 'room',
		sender_id: 'did:someone',
		content: id,
		type: 'text',
		created_at: minute(n)
	});
	const reply = (id: string, n: number, content = id) =>
		emit(WsOp.INTERACTION_UPDATE, {
			id: 'other',
			channel_id: 'room',
			status: 'private',
			message: { ...message(`private:${id}`, n), content, ephemeral: true }
		});
	const shown = () => getMessages().list.map((m) => m.content);
	const page = (from: number, to: number) =>
		Array.from({ length: to - from }, (_, i) => message(`m${from + i}`, from + i));

	it('sit in place, change and go, without becoming history', () => {
		setCurrentChannel('room', []);
		setCurrentChannel('room', [message('a', 1)]);
		reply('x', 2, 'before');
		addMessage(message('b', 3));
		expect(shown()).toEqual(['a', 'before', 'b']);
		reply('x', 2, 'after');
		expect(shown()).toEqual(['a', 'after', 'b']);

		setCurrentChannel('elsewhere', []);
		setCurrentChannel('room', [], false);
		expect(shown()).toEqual([]);
		setCurrentChannel('room', [message('a', 1), message('b', 3)]);
		expect(shown()).toEqual(['a', 'after', 'b']);
		emit(WsOp.INTERACTION_UPDATE, {
			id: 'other',
			channel_id: 'room',
			status: 'private_deleted',
			message_id: 'private:x'
		});
		expect(shown()).toEqual(['a', 'b']);
	});

	it('show in a channel nobody has written in', () => {
		setCurrentChannel('quiet', []);
		emit(WsOp.INTERACTION_UPDATE, {
			id: 'q',
			channel_id: 'quiet',
			status: 'private',
			message: { ...message('hello', 1), id: 'private:q', channel_id: 'quiet' }
		});
		expect(shown()).toEqual(['hello']);
	});

	it('wait for the page they belong to', () => {
		setCurrentChannel('elsewhere', []);
		reply('old', 5);
		setCurrentChannel('room', []);
		setCurrentChannel('room', page(10, 60));
		expect(getMessages().list[0].id).toBe('m10');
		setCurrentChannel('room', [...page(0, 10), ...getMessages().list]);
		expect(shown().slice(5, 7)).toEqual(['m5', 'old']);
		expect(shown()).toHaveLength(61);
	});
});
