import {
	INTERACTION_ANSWER_MS,
	INTERACTION_LIFE_MS,
	Permissions,
	stringToRecordId,
	WsOp,
	type InteractionInput
} from '@slyng/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InteractionService } from './interaction.service';

const TEO = 'did:syr:teo';
const MAREN = 'did:syr:maren';
const BOT = 'did:syr:bot';
const OTHER_BOT = 'did:syr:other';
const CHANNEL = 'channel:1';
const DM = 'channel:dm';

const command = {
	id: 'bot_command:1',
	bot_did: BOT,
	name: 'roll',
	description: 'Roll',
	direct_messages: true,
	options: [
		{
			type: 'integer',
			name: 'sides',
			description: 's',
			required: false,
			choices: [],
			autocomplete: true
		},
		{
			type: 'user',
			name: 'who',
			description: 'w',
			required: false,
			choices: [],
			autocomplete: false
		},
		{
			type: 'channel',
			name: 'where',
			description: 'w',
			required: false,
			choices: [],
			autocomplete: false
		},
		{
			type: 'role',
			name: 'role',
			description: 'r',
			required: false,
			choices: [],
			autocomplete: false
		}
	]
};
const buttons = [
	{ components: [{ type: 'button', custom_id: 'go', label: 'Go', style: 'primary' }] }
];

let sent: { to: string; op: number; d: any }[];
let readable: Record<string, string[]>;
let online: boolean;
let trying: boolean;
let counted: [string, number, number][];
let botPermissions: bigint;
let needs: string | undefined;
let stored: Record<string, any>;
let participants: any[];
let service: InteractionService;
const replied = vi.fn(async () => {});
let create: ReturnType<typeof vi.fn>;

beforeEach(() => {
	vi.useFakeTimers();
	sent = [];
	online = true;
	trying = false;
	counted = [];
	botPermissions = ~0n;
	needs = undefined;
	stored = {};
	participants = [];
	replied.mockClear();
	readable = { [TEO]: [CHANNEL, DM], [MAREN]: [CHANNEL, 'channel:secret'], [BOT]: [CHANNEL, DM] };
	const channels: Record<string, any> = {
		[CHANNEL]: { id: CHANNEL, server_id: 'server:1', type: 'text' },
		'channel:secret': { id: 'channel:secret', server_id: 'server:1', type: 'text' },
		'channel:elsewhere': { id: 'channel:elsewhere', server_id: 'server:2', type: 'text' },
		[DM]: { id: DM, type: 'direct' }
	};
	const roles: Record<string, any> = {
		'server_role:1': { server_id: 'server:1' },
		'server_role:2': { server_id: 'server:2' }
	};
	const row = (from: Record<string, any>) => async (id: string) => {
		const found = from[id];
		if (!found) return null;
		const ref = (v: string) => stringToRecordId.decode(v);
		return {
			...found,
			id: ref(id),
			...(found.server_id ? { server_id: ref(found.server_id) } : {}),
			...(found.channel_id ? { channel_id: ref(found.channel_id) } : {})
		};
	};
	let n = 0;
	create = vi.fn(async (channel_id, sender_id, content, _r, _a, extra) => {
		const id = `message:${++n}`;
		stored[id] = { id, channel_id, sender_id, content, ...extra };
		return stored[id];
	});
	const messages = {
		create,
		update: async (id: string, _: string, parts: any) =>
			Object.assign(stored[id], JSON.parse(JSON.stringify(parts))),
		delete: async (id: string) => void (stored[id].deleted = true),
		checkParts: async () => ({ previews: true })
	};
	service = new InteractionService(
		{
			available: async (_: string, user: string) =>
				user === TEO ? [{ ...command, bot_permissions: needs }] : []
		} as never,
		messages as never,
		{ findById: (id: string) => row(stored)(id) } as never,
		{ findById: row(channels) } as never,
		{
			findMany: async () => participants
		} as never,
		{ findOne: async () => null } as never,
		{ findById: row(roles) } as never,
		{
			canReadChannels: async (did: string, ids: string[]) =>
				new Set(ids.filter((id) => readable[did]?.includes(id))),
			isMember: async (did: string) => [TEO, MAREN, BOT].includes(did),
			isParticipant: async (did: string) => [TEO, BOT].includes(did)
		} as never,
		{ computePermissions: async (did: string) => (did === BOT ? botPermissions : ~0n) } as never,
		{ canDM: async () => ({ allowed: true }) } as never,
		{ replied } as never,
		{
			isOnline: () => online,
			emitToUser: (to: string, { op, d }: any) => sent.push({ to, op, d: structuredClone(d) })
		} as never,
		{ canUse: async (did: string) => did !== MAREN || !trying } as never,
		{
			add: async (bot: string, _day: string, commands: number, errors: number) => {
				counted.push([bot, commands, errors]);
			}
		} as never
	);
});
afterEach(() => {
	vi.useRealTimers();
});

const roll = (options: { name: string; value: string | number | boolean }[] = []) =>
	({ type: 'command', command_id: command.id, options }) as InteractionInput;
const click = (message_id: string, custom_id = 'go') =>
	({ type: 'component', message_id, custom_id, values: [] }) as InteractionInput;
const updates = (id: string) =>
	sent.filter((s) => s.op === WsOp.INTERACTION_UPDATE && s.d.id === id).map((s) => s.d);
const status = (err: any) => err.getStatus();
const refused = (work: Promise<unknown>) =>
	work.then(() => {
		throw new Error('It was allowed');
	}, status);
const say = (content: string, extra: object = {}, ephemeral = false) =>
	({ type: 'message', body: { content, ...extra }, ephemeral }) as never;

describe('using a command', () => {
	it('is counted for its makers, with the ones it never answered', async () => {
		vi.useFakeTimers();
		const { id } = await service.use(CHANNEL, TEO, roll());
		await service.respond(id, BOT, say('4'));
		await service.use(CHANNEL, TEO, roll());
		vi.advanceTimersByTime(60_000);
		online = false;
		await refused(service.use(CHANNEL, TEO, roll()));
		expect(counted).toEqual([
			[BOT, 1, 0],
			[BOT, 1, 0],
			[BOT, 0, 1],
			[BOT, 1, 1]
		]);
	});

	it('of a sandbox is only for those who make or test it, also by its buttons', async () => {
		trying = true;
		stored['message:form'] = {
			id: 'message:form',
			channel_id: CHANNEL,
			sender_id: BOT,
			content: 'Go?',
			components: buttons
		};
		await expect(service.use(CHANNEL, MAREN, click('message:form'))).rejects.toThrow('sandbox');
		expect(sent).toHaveLength(0);
	});

	it('reaches only its bot, and the answer says what it answers', async () => {
		const { id } = await service.use(CHANNEL, TEO, roll([{ name: 'sides', value: 6 }]));
		expect(sent).toHaveLength(1);
		expect(sent[0]).toMatchObject({
			to: BOT,
			op: WsOp.INTERACTION_CREATE,
			d: { id, user_id: TEO, command_name: 'roll', options: [{ name: 'sides', value: 6 }] }
		});
		await service.respond(id, BOT, say('4'));
		expect(create.mock.calls[0][5]).toEqual({ interaction: { id, name: 'roll', user_id: TEO } });
		expect(updates(id)).toMatchObject([{ status: 'answered' }]);
	});

	it.each([
		['a person who is not here', { name: 'who', value: 'did:syr:stranger' }, 400],
		['a channel they cannot see', { name: 'where', value: 'channel:secret' }, 400],
		['a channel of another server', { name: 'where', value: 'channel:elsewhere' }, 400],
		['something that is no channel', { name: 'where', value: 'message:1' }, 400],
		['a role of another server', { name: 'role', value: 'server_role:2' }, 400],
		['a wrong value', { name: 'sides', value: 'six' }, 400]
	])('refuses %s', async (_, option, code) => {
		expect(await refused(service.use(CHANNEL, TEO, roll([option])))).toBe(code);
		expect(sent).toEqual([]);
	});

	it('accepts people, channels and roles that are here', async () => {
		await service.use(
			CHANNEL,
			TEO,
			roll([
				{ name: 'who', value: MAREN },
				{ name: 'where', value: CHANNEL },
				{ name: 'role', value: 'server_role:1' }
			])
		);
		expect(sent).toHaveLength(1);
	});

	it('refuses someone who does not have the command, and a channel out of reach', async () => {
		expect(await refused(service.use(CHANNEL, MAREN, roll()))).toBe(404);
		expect(await refused(service.use('channel:secret', TEO, roll()))).toBe(403);
	});

	it('says at once when the bot is offline', async () => {
		online = false;
		expect(await refused(service.use(CHANNEL, TEO, roll()))).toBe(503);
	});

	it('is refused without asking the bot, when the bot may not do what it needs here', async () => {
		needs = String(Permissions.EMBED_LINKS | Permissions.ATTACH_FILES);
		botPermissions = ~Permissions.ATTACH_FILES & ~(1n << 30n);
		// Not even a matter of being online.
		online = false;
		const error = await service.use(CHANNEL, TEO, roll()).catch((e) => e);
		expect(status(error)).toBe(403);
		expect(error.message).toContain('needs the permission: "Attach files"');
		expect(error.getResponse().missing).toBeUndefined();
		expect(sent).toEqual([]);

		online = true;
		botPermissions = BigInt(needs);
		await service.use(CHANNEL, TEO, roll());
		expect(sent).toHaveLength(1);
	});

	it('is limited per person', async () => {
		const tries = await Promise.allSettled(
			Array.from({ length: 12 }, () => service.use(CHANNEL, TEO, roll()))
		);
		expect(tries.filter((t) => t.status === 'rejected')).toHaveLength(2);
	});

	it('accepts the conversation when used in a direct message', async () => {
		participants = [{ id: 'p:1', user_id: TEO, state: 'request' }];
		stored['message:9'] = { channel_id: DM, sender_id: BOT, components: buttons };
		expect(await refused(service.use(DM, TEO, click('message:9')))).toBe(403);
		await service.use(DM, TEO, roll());
		expect(replied).toHaveBeenCalledWith(DM, TEO);
	});
});

describe('answering', () => {
	it('fails after three seconds of nothing', async () => {
		const { id } = await service.use(CHANNEL, TEO, roll());
		vi.advanceTimersByTime(INTERACTION_ANSWER_MS);
		expect(updates(id)).toMatchObject([{ status: 'failed' }]);
		expect(await refused(service.respond(id, BOT, say('late')))).toBe(404);
	});

	it('works once, and for its own bot only', async () => {
		const { id } = await service.use(CHANNEL, TEO, roll());
		expect(await refused(service.respond(id, OTHER_BOT, say('mine')))).toBe(404);
		const both = await Promise.allSettled([
			service.respond(id, BOT, say('a')),
			service.respond(id, BOT, say('b'))
		]);
		expect(both.map((b) => b.status)).toEqual(['fulfilled', 'rejected']);
		expect(create).toHaveBeenCalledTimes(1);
		expect(await refused(service.followUp(id, OTHER_BOT, { content: 'x' } as never, false))).toBe(
			404
		);
		expect(await refused(service.remove(id, OTHER_BOT, '@original'))).toBe(404);
	});

	it('can be tried again when it was refused', async () => {
		const { id } = await service.use(CHANNEL, TEO, roll());
		expect(await refused(service.respond(id, BOT, say(' ')))).toBe(400);
		await service.respond(id, BOT, say('4'));
	});

	it('has fifteen minutes for the rest', async () => {
		const { id } = await service.use(CHANNEL, TEO, roll());
		await service.respond(id, BOT, { type: 'defer', ephemeral: false } as never);
		vi.advanceTimersByTime(INTERACTION_LIFE_MS - 1);
		await service.edit(id, BOT, '@original', { content: 'done' } as never);
		await service.followUp(id, BOT, { content: 'more' } as never, false);
		expect(create).toHaveBeenCalledTimes(2);
		vi.advanceTimersByTime(1);
		expect(await refused(service.followUp(id, BOT, { content: 'x' } as never, false))).toBe(404);
		expect(updates(id).map((u) => u.status)).toEqual(['deferred', 'answered']);
	});

	it('changes only messages of this interaction', async () => {
		stored['message:77'] = { channel_id: CHANNEL, sender_id: BOT, content: 'older' };
		const { id } = await service.use(CHANNEL, TEO, roll());
		await service.respond(id, BOT, say('4'));
		expect(await refused(service.edit(id, BOT, 'message:77', { content: 'x' } as never))).toBe(404);
		await service.remove(id, BOT, '@original');
		expect(stored['message:1'].deleted).toBe(true);
	});

	it('needs the right to write for a public answer, not for a private one', async () => {
		botPermissions = 0n;
		const { id } = await service.use(CHANNEL, TEO, roll());
		expect(await refused(service.respond(id, BOT, say('4')))).toBe(403);
		await service.respond(id, BOT, say('4', {}, true));
		expect(create).not.toHaveBeenCalled();
	});

	it('stops when the bot loses the channel', async () => {
		const { id } = await service.use(CHANNEL, TEO, roll());
		readable[BOT] = [];
		expect(await refused(service.respond(id, BOT, say('4', {}, true)))).toBe(403);
	});

	it('answers an autocomplete with suggestions only', async () => {
		const { id } = await service.use(CHANNEL, TEO, {
			type: 'autocomplete',
			command_id: command.id,
			focused: 'sides',
			options: [
				{ name: 'sides', value: 'si' },
				{ name: 'who', value: 'did:syr:stranger' }
			]
		} as InteractionInput);
		expect(sent[0].d.options).toEqual([{ name: 'sides', value: 'si' }]);
		expect(await refused(service.respond(id, BOT, say('4')))).toBe(400);
		await service.respond(id, BOT, {
			type: 'choices',
			choices: [{ name: 'Six', value: 6 }]
		} as never);
		expect(updates(id)).toMatchObject([{ status: 'choices', choices: [{ value: 6 }] }]);
		expect(
			await refused(
				service.use(CHANNEL, TEO, {
					type: 'autocomplete',
					command_id: command.id,
					focused: 'who',
					options: []
				} as InteractionInput)
			)
		).toBe(400);
	});
});

describe('private replies', () => {
	async function reply() {
		const { id } = await service.use(CHANNEL, TEO, roll());
		const { message } = await service.respond(id, BOT, say('psst', { components: buttons }, true));
		return { id, message: message as any };
	}

	it('go to that person and nowhere else', async () => {
		const { id, message } = await reply();
		expect(message).toMatchObject({ ephemeral: true, content: 'psst' });
		expect(message.id).toMatch(/^private:/);
		expect(create).not.toHaveBeenCalled();
		const got = sent.filter((s) => JSON.stringify(s.d).includes('psst'));
		expect(got.map((s) => s.to)).toEqual([TEO]);
		expect(updates(id).map((u) => u.status)).toEqual(['private', 'answered']);
	});

	it('have buttons that work, for that person, for fifteen minutes', async () => {
		const { message } = await reply();
		expect(await refused(service.use(CHANNEL, MAREN, click(message.id)))).toBe(404);
		const { id } = await service.use(CHANNEL, TEO, click(message.id));
		await service.respond(id, BOT, { type: 'update', body: { content: 'pressed' } } as never);
		expect(updates(id)[0]).toMatchObject({
			status: 'private',
			message: { id: message.id, content: 'pressed' }
		});
		vi.advanceTimersByTime(INTERACTION_LIFE_MS);
		expect(await refused(service.use(CHANNEL, TEO, click(message.id)))).toBe(404);
	});

	it('can be taken back', async () => {
		const { id, message } = await reply();
		await service.remove(id, BOT, '@original');
		expect(updates(id).at(-1)).toMatchObject({ status: 'private_deleted', message_id: message.id });
	});
});

describe('buttons and forms', () => {
	beforeEach(() => {
		stored['message:50'] = {
			channel_id: CHANNEL,
			sender_id: BOT,
			content: 'x',
			components: buttons
		};
		stored['message:51'] = { channel_id: 'channel:secret', sender_id: BOT, components: buttons };
	});

	it('refuses what the message does not offer, or a message from elsewhere', async () => {
		expect(await refused(service.use(CHANNEL, TEO, click('message:50', 'nope')))).toBe(400);
		expect(await refused(service.use(CHANNEL, TEO, click('message:51')))).toBe(404);
		stored['message:50'].deleted = true;
		expect(await refused(service.use(CHANNEL, TEO, click('message:50')))).toBe(404);
	});

	it('takes a form from the person it was shown to, once', async () => {
		const { id } = await service.use(CHANNEL, TEO, click('message:50'));
		const form = {
			custom_id: 'why',
			title: 'Why',
			fields: [{ custom_id: 'a', label: 'A', style: 'short', required: true }]
		};
		await service.respond(id, BOT, { type: 'form', form } as never);
		expect(updates(id)).toMatchObject([{ status: 'form', bot_did: BOT }]);
		const submit = (a: string) =>
			({ type: 'form', interaction_id: id, fields: { a } }) as InteractionInput;

		expect(await refused(service.use(CHANNEL, MAREN, submit('x')))).toBe(404);
		expect(await refused(service.use(CHANNEL, TEO, submit('')))).toBe(400);
		const first = await service.use(CHANNEL, TEO, submit('x'));
		expect(await refused(service.use(CHANNEL, TEO, submit('x')))).toBe(409);
		// Nobody answered, so it may be sent again.
		vi.advanceTimersByTime(INTERACTION_ANSWER_MS);
		expect(updates(first.id)).toMatchObject([{ status: 'failed' }]);
		const second = await service.use(CHANNEL, TEO, submit('x'));
		await service.respond(second.id, BOT, { type: 'update', body: { components: [] } } as never);
		expect(stored['message:50'].components).toEqual([]);
	});

	it('cannot change a message when a command asked', async () => {
		const { id } = await service.use(CHANNEL, TEO, roll());
		expect(await refused(service.respond(id, BOT, { type: 'defer_update' } as never))).toBe(400);
	});
});
