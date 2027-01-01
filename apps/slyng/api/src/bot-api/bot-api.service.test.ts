import { Client, credentials, Metadata, status, type ClientDuplexStream } from '@grpc/grpc-js';
import type { ConfigService } from '@nestjs/config';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Subject } from 'rxjs';
import { WsOp } from '@slyng/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthService } from '../auth/auth.service';
import type { ChatGateway } from '../gateway/chat.gateway';
import type { EventStream } from '../gateway/connection';
import { BotApiService } from './bot-api.service';
import { BotClient } from './proto';
import { RESUME_MS } from './session';
import type { SightService } from './sight.service';
import type { Fields } from './wire';

const BOT = 'did:syr:bot';
const TOKENS: Record<string, { did: string; token_id: string }> = {
	'Bot good': { did: BOT, token_id: 'bot_token:1' },
	'Bot second': { did: BOT, token_id: 'bot_token:2' },
	'Bot other': { did: 'did:syr:other', token_id: 'bot_token:3' }
};

/** Subscriptions and delivery the way the real one does them. */
class FakeGateway {
	readonly serverEvents = new Subject<{ serverId: string; event: { op: number; d: unknown } }>();
	readonly clients = new Map<EventStream, Set<string>>();
	readonly heard: { op: number; d: unknown }[] = [];
	readonly evictFromCall = vi.fn(async () => {});

	async handleConnection(client: EventStream) {
		this.clients.set(client, new Set());
	}
	handleMessage(client: EventStream, { op, d }: { op: number; d: any }) {
		const topics = this.clients.get(client);
		if (op === WsOp.IDENTIFY) {
			return client.deliver({ op: WsOp.READY, d: { user_id: BOT, presences: [] } });
		}
		if (op === WsOp.SUBSCRIBE) {
			for (const id of d.channel_ids) topics?.add(id);
			return client.deliver({ op: WsOp.SUBSCRIBED, d });
		}
		if (op === WsOp.UNSUBSCRIBE) for (const id of d.channel_ids) topics?.delete(id);
		else this.heard.push({ op, d });
	}
	async handleDisconnect(client: EventStream) {
		this.clients.delete(client);
	}
	emit(topic: string, op: number, d: unknown) {
		for (const [client, topics] of this.clients) if (topics.has(topic)) client.deliver({ op, d });
		this.serverEvents.next({ serverId: topic, event: { op, d } });
	}
	toBot(op: number, d: unknown) {
		for (const client of this.clients.keys()) client.deliver({ op, d });
	}
	revoke() {
		for (const client of [...this.clients.keys()]) {
			client.deliver({ op: WsOp.SESSION_ENDED, d: { reason: 'This token was revoked' } });
			client.close(4001, 'Session ended');
		}
	}
}

/** One bot on `server:a`, whose channels the tests change. */
class FakeSight {
	servers = new Map([['server:a', ['channel:1', 'channel:2']]]);
	serversOf = async () => [...this.servers.keys()];
	server = async (_: string, id: string) => {
		const channels = this.servers.get(id);
		return channels
			? {
					server: { id, name: 'A' },
					channels: channels.map((c) => ({ id: c, server_id: id, type: 'text' }))
				}
			: null;
	};
	peopleIn = async () => [BOT, 'did:syr:teo'];
	member = async (server_id: string, user_id: string) => ({ server_id, user_id, role_ids: [] });
	conversations = async () => [
		{ id: 'channel:dm', type: 'direct', other_user_id: 'did:syr:teo', others: ['did:syr:teo'] }
	];
	calls: Record<string, Fields[]> = {};
	callsIn = (id: string) => this.calls[id] ?? [];
}

let http: Server;
let requests: { req: IncomingMessage; body: string }[];
let answer: (req: IncomingMessage) => { status: number; body: unknown };
let gateway: FakeGateway;
let sight: FakeSight;
let service: BotApiService;
let client: InstanceType<typeof BotClient>;

beforeEach(async () => {
	requests = [];
	answer = (req) =>
		req.url?.startsWith('/api/public/profile')
			? { status: 200, body: { data: { username: 'helper', bot: true } } }
			: { status: 200, body: [] };
	http = createServer((req, res) => {
		let body = '';
		req.on('data', (c) => (body += c));
		req.on('end', () => {
			requests.push({ req, body });
			const reply = answer(req);
			res.writeHead(reply.status, { 'content-type': 'application/json' });
			res.end(JSON.stringify(reply.body));
		});
	});
	await new Promise<void>((done) => http.listen(0, '127.0.0.1', done));
	const env: Record<string, unknown> = {
		BOT_GRPC_PORT: '0',
		SLYNG_API_PORT: (http.address() as AddressInfo).port
	};
	gateway = new FakeGateway();
	sight = new FakeSight();
	service = new BotApiService(
		{ get: (key: string, or?: unknown) => env[key] ?? or } as unknown as ConfigService,
		{ findBot: async (token: string) => TOKENS[token] ?? null } as unknown as AuthService,
		gateway as unknown as ChatGateway,
		sight as unknown as SightService
	);
	await service.onApplicationBootstrap();
	client = new BotClient(`127.0.0.1:${service.port}`, credentials.createInsecure());
});
afterEach(async () => {
	vi.useRealTimers();
	client.close();
	await service.onModuleDestroy();
	http.closeAllConnections();
	http.close();
});

function meta(authorization?: string, extra: Record<string, string> = {}) {
	const metadata = new Metadata();
	if (authorization) metadata.set('authorization', authorization);
	for (const [key, value] of Object.entries(extra)) metadata.set(key, value);
	return metadata;
}

const call = (name: string, request: Fields = {}, metadata = meta('Bot good')) =>
	new Promise<any>((resolve, reject) =>
		(client as any)[name](request, metadata, (err: unknown, reply: unknown) =>
			err ? reject(err) : resolve(reply)
		)
	);

/** A bot on the stream, and all it was told. */
function connect(hello: Fields = {}, token = 'Bot good') {
	const stream = client.Connect(meta(token)) as ClientDuplexStream<Fields, any>;
	const events: any[] = [];
	let error: any;
	let closed = false;
	stream.on('data', (e) => events.push(e));
	stream.on('error', (e) => (error = e));
	stream.on('end', () => (closed = true));
	stream.write({ hello });
	return {
		stream,
		events,
		error: () => error,
		closed: () => closed,
		of: (kind: string) => events.filter((e) => e.event === kind).map((e) => e[kind]),
		next: (kind: string, n = 1) =>
			vi.waitFor(
				() => {
					const found = events.filter((e) => e.event === kind);
					if (found.length < n) throw new Error(`No ${kind}: ${events.map((e) => e.event)}`);
					return found[n - 1];
				},
				{ timeout: 3_000 }
			)
	};
}
const message = (channel_id: string, content: string) => ({ id: 'message:1', channel_id, content });

describe('calls', () => {
	it.each([undefined, 'Bot bad', 'Bearer good', 'good', 'slyng_session=x'])(
		'refuses %s',
		async (token) => {
			await expect(call('ListServers', {}, meta(token))).rejects.toMatchObject({
				code: status.UNAUTHENTICATED
			});
			expect(requests).toHaveLength(0);
		}
	);

	it('go to the HTTP API with the token and nothing else the bot sent', async () => {
		answer = () => ({ status: 201, body: { id: 'message:9', content: 'hi', reactions: [] } });
		const sent = await call(
			'SendMessage',
			{ channel_id: 'channel:1', body: { content: 'hi' } },
			meta('Bot good', { 'x-forwarded-for': '1.2.3.4', cookie: 'slyng_session=x' })
		);
		expect(sent).toMatchObject({ id: 'message:9', content: 'hi' });
		const [{ req, body }] = requests;
		expect(`${req.method} ${req.url}`).toBe('POST /api/channels/channel%3A1/messages');
		expect(JSON.parse(body)).toEqual({ content: 'hi' });
		expect(req.headers).toMatchObject({ authorization: 'Bot good' });
		expect(req.headers['x-forwarded-for']).toBeUndefined();
		expect(req.headers.cookie).toBeUndefined();
	});

	it('fail with a code, the message, and how long to wait', async () => {
		answer = () => ({ status: 403, body: { message: 'SEND_MESSAGES required' } });
		await expect(call('ListServers')).rejects.toMatchObject({
			code: status.PERMISSION_DENIED,
			details: 'SEND_MESSAGES required'
		});
		answer = () => ({ status: 429, body: { message: 'Slow mode', retry_after: 3 } });
		const err = await call('ListServers').catch((e) => e);
		expect(err.code).toBe(status.RESOURCE_EXHAUSTED);
		expect(err.metadata.get('retry-after-ms')).toEqual(['3000']);
	});

	it('are counted per bot, not per connection', async () => {
		const results = await Promise.allSettled(Array.from({ length: 90 }, () => call('ListServers')));
		const refused = results.filter((r) => r.status === 'rejected');
		expect(refused.length).toBeGreaterThan(5);
		expect((refused[0] as PromiseRejectedResult).reason).toMatchObject({
			code: status.RESOURCE_EXHAUSTED
		});
		await expect(call('ListServers', {}, meta('Bot other'))).resolves.toBeDefined();
	});
});

describe('the stream', () => {
	it('refuses a wrong token', async () => {
		const bot = connect({}, 'Bot bad');
		await vi.waitFor(() => expect(bot.error()).toMatchObject({ code: status.UNAUTHENTICATED }));
	});

	it('starts with all the bot can see, then numbers what happens', async () => {
		const bot = connect();
		const { ready, sequence } = await bot.next('ready');
		expect(sequence).toBe(1);
		expect(ready.user).toMatchObject({ id: BOT, username: 'helper', bot: true });
		expect(ready.channels.map((c: Fields) => c.id)).toEqual([
			'channel:1',
			'channel:2',
			'channel:dm'
		]);
		gateway.emit('channel:1', WsOp.MESSAGE_CREATE, message('channel:1', 'one'));
		gateway.emit('channel:dm', WsOp.MESSAGE_CREATE, message('channel:dm', 'two'));
		// Nothing the proto has a place for.
		gateway.emit('channel:1', WsOp.COMMANDS_UPDATE, { channel_id: 'channel:1' });
		await bot.next('message_create', 2);
		expect(bot.events.map((e) => e.sequence)).toEqual([1, 2, 3]);
	});

	it('passes on what the bot says, and answers its heartbeat', async () => {
		const bot = connect();
		await bot.next('ready');
		bot.stream.write({ heartbeat: {} });
		bot.stream.write({ typing: { channel_id: 'channel:1' } });
		await bot.next('heartbeat');
		await vi.waitFor(() =>
			expect(gateway.heard).toEqual([{ op: WsOp.TYPING_START, d: { channel_id: 'channel:1' } }])
		);
	});

	it('goes silent on a channel the moment the bot loses it', async () => {
		const bot = connect();
		await bot.next('ready');
		sight.servers.set('server:a', ['channel:1']);
		gateway.emit('server:a', WsOp.PERMISSION_OVERRIDE_UPDATE, { server_id: 'server:a' });
		// Sent before the server has had time to look, and still not for this bot.
		gateway.toBot(WsOp.MESSAGE_CREATE, message('channel:2', 'secret'));
		gateway.emit('channel:1', WsOp.MESSAGE_CREATE, message('channel:1', 'fine'));
		await bot.next('message_create');
		expect(bot.of('channel_delete')).toMatchObject([{ id: 'channel:2', server_id: 'server:a' }]);
		expect(bot.of('message_create')).toMatchObject([{ content: 'fine' }]);
		expect([...gateway.clients.values()][0]).not.toContain('channel:2');
		expect(gateway.evictFromCall).toHaveBeenCalledWith(BOT, 'server:a', ['channel:2']);

		// And back again.
		sight.servers.set('server:a', ['channel:1', 'channel:2']);
		gateway.emit('server:a', WsOp.ROLE_UPDATE, { id: 'server_role:1', server_id: 'server:a' });
		expect((await bot.next('channel_create')).channel_create.id).toBe('channel:2');
		gateway.emit('channel:2', WsOp.MESSAGE_CREATE, message('channel:2', 'hello'));
		await bot.next('message_create', 2);
	});

	it('follows a server it is added to, and forgets one it is removed from', async () => {
		const bot = connect();
		await bot.next('ready');
		sight.servers.set('server:b', ['channel:b']);
		sight.calls['server:b'] = [
			{ user_id: 'did:syr:teo', channel_id: 'channel:b', server_id: 'server:b' },
			{ user_id: 'did:syr:ines', channel_id: 'channel:hidden', server_id: 'server:b' }
		];
		gateway.emit('server:b', WsOp.MEMBER_UPDATE, { server_id: 'server:b', user_id: BOT });
		await bot.next('server_create');
		await bot.next('channel_create');
		// Who was in a call there already, where it can see.
		await bot.next('voice_state_update');
		expect(bot.of('voice_state_update')).toMatchObject([
			{ action: 'join', state: { user_id: 'did:syr:teo', channel_id: 'channel:b' } }
		]);
		sight.servers.delete('server:b');
		gateway.emit('server:b', WsOp.MEMBER_REMOVE, { server_id: 'server:b', user_id: BOT });
		expect((await bot.next('server_delete')).server_delete.server_id).toBe('server:b');
		expect([...gateway.clients.values()][0]).not.toContain('channel:b');
	});

	it('tells which call someone left, as bots can be in several', async () => {
		const other = { user_id: 'did:syr:other', server_id: 'server:a' };
		sight.calls['server:a'] = [{ ...other, channel_id: 'channel:1' }];
		const bot = connect();
		expect((await bot.next('ready')).ready.voice_states).toHaveLength(1);
		const say = (d: Fields) => gateway.emit('server:a', WsOp.VOICE_STATE_UPDATE_BROADCAST, d);
		say({ action: 'state_update', joined: true, ...other, channel_id: 'channel:2' });
		say({ action: 'state_update', ...other, channel_id: 'channel:hidden' });
		say({ action: 'leave', ...other, channel_id: 'channel:1' });
		say({ action: 'leave', ...other, channel_id: 'channel:hidden' });
		say({ action: 'state_update', ...other, channel_id: 'channel:2' });
		await bot.next('voice_state_update', 3);
		expect(
			bot
				.of('voice_state_update')
				.map(({ action, state }: { action: string; state: Fields }) => [action, state.channel_id])
		).toEqual([
			['join', 'channel:2'],
			['leave', 'channel:1'],
			['state_update', 'channel:2']
		]);
		bot.stream.write({ voice: { channel_id: 'channel:2', in_call: false } });
		await vi.waitFor(() =>
			expect(gateway.heard).toMatchObject([
				{ op: WsOp.VOICE_STATE_UPDATE, d: { channel_id: 'channel:2', in_call: false } }
			])
		);
	});

	it('keeps its other calls when it hears who is in a new one', async () => {
		const bot = connect();
		await bot.next('ready');
		const mine = { user_id: BOT };
		for (const channel_id of ['channel:1', 'channel:2']) {
			gateway.toBot(WsOp.VOICE_STATE_UPDATE_BROADCAST, {
				action: 'channel_users',
				channel_id,
				users: [mine]
			});
		}
		await bot.next('voice_state_update', 2);
		const heard = bot.of('voice_state_update');
		expect(heard.map((e: Fields) => [e.action, (e.state as Fields).channel_id])).toEqual([
			['join', 'channel:1'],
			['join', 'channel:2']
		]);
	});

	it('says in a way programs can read that there are too many calls', async () => {
		answer = () => ({ status: 409, body: { message: 'Too many', code: 'too_many_calls' } });
		const metadata = new Metadata();
		metadata.set('authorization', 'Bot good');
		const error = await new Promise<{ code: number; metadata: Metadata }>((done) =>
			(client as unknown as Record<string, CallableFunction>).GetVoiceToken(
				{ channel_id: 'channel:1' },
				metadata,
				(err: { code: number; metadata: Metadata }) => done(err)
			)
		);
		expect(error.code).toBe(status.ALREADY_EXISTS);
		expect(error.metadata.get('error-code')).toEqual(['too_many_calls']);
	});

	it('closes rather than guess when it cannot tell what the bot may see', async () => {
		const bot = connect();
		await bot.next('ready');
		sight.server = async () => {
			throw new Error('database gone');
		};
		gateway.emit('server:a', WsOp.ROLE_UPDATE, { id: 'server_role:1', server_id: 'server:a' });
		gateway.toBot(WsOp.MESSAGE_CREATE, message('channel:2', 'secret'));
		expect((await bot.next('disconnected')).disconnected.reconnect).toBe(true);
		expect(bot.of('message_create')).toEqual([]);
	});

	it('picks up where it left off', async () => {
		const first = connect();
		const { ready } = await first.next('ready');
		first.stream.cancel();
		await vi.waitFor(() => expect([...gateway.clients.keys()][0].waiting).toBe(true));
		gateway.emit('channel:1', WsOp.MESSAGE_CREATE, message('channel:1', 'missed'));
		// Too late to answer by the time it is back.
		gateway.toBot(WsOp.INTERACTION_CREATE, { id: 'interaction:1' });

		const second = connect({ session_id: ready.session_id, last_sequence: 1 });
		await second.next('message_create');
		expect(second.events.map((e) => [e.event, e.sequence])).toEqual([
			['resumed', 0],
			['message_create', 2]
		]);
	});

	it.each([
		['another token of the same bot', 'Bot second', 1],
		['another bot', 'Bot other', 1],
		['a number it never got to', 'Bot good', 99]
	])('starts afresh for %s', async (_, token, last_sequence) => {
		const first = connect();
		const { ready } = await first.next('ready');
		const second = connect({ session_id: ready.session_id, last_sequence }, token);
		expect((await second.next('ready')).ready.session_id).not.toBe(ready.session_id);
		expect(second.of('resumed')).toEqual([]);
	});

	it('ends for good when the token is revoked', async () => {
		const bot = connect();
		const { ready } = await bot.next('ready');
		gateway.revoke();
		expect((await bot.next('disconnected')).disconnected).toEqual({
			reason: 'This token was revoked',
			reconnect: false
		});
		await vi.waitFor(() => expect(bot.closed()).toBe(true));
		const again = connect({ session_id: ready.session_id, last_sequence: 1 });
		await again.next('ready');
		expect(again.of('resumed')).toEqual([]);
	});

	it('is dropped while waiting too, when the token is revoked', async () => {
		const bot = connect();
		await bot.next('ready');
		bot.stream.cancel();
		await vi.waitFor(() => expect([...gateway.clients.keys()][0].waiting).toBe(true));
		gateway.revoke();
		await vi.waitFor(() => expect(gateway.clients.size).toBe(0));
	});

	it('forgets a bot that says goodbye', async () => {
		const bot = connect();
		await bot.next('ready');
		bot.stream.end();
		await vi.waitFor(() => expect(gateway.clients.size).toBe(0));
	});

	it('hangs up on a bot that does not read', async () => {
		const bot = connect();
		await bot.next('ready');
		bot.stream.pause();
		const text = 'x'.repeat(100_000);
		for (let i = 0; i < 120 && gateway.clients.size; i++) {
			gateway.emit('channel:1', WsOp.MESSAGE_CREATE, message('channel:1', text));
			await new Promise((r) => setImmediate(r));
		}
		await vi.waitFor(() => expect(gateway.clients.size).toBe(0));
	});

	it('allows only so many at a time', async () => {
		const open = Array.from({ length: 5 }, () => connect());
		await Promise.all(open.map((b) => b.next('ready')));
		const sixth = connect();
		await vi.waitFor(() => expect(sixth.error()?.code).toBe(status.RESOURCE_EXHAUSTED));
	});

	it('hangs up after 90 seconds of silence, and gives up two minutes later', async () => {
		vi.useFakeTimers({
			toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date']
		});
		const real = () => new Promise((r) => setImmediate(r));
		const until = async (done: () => boolean) => {
			for (let i = 0; i < 5_000 && !done(); i++) await real();
			expect(done()).toBe(true);
		};
		const bot = connect();
		await until(() => bot.of('ready').length > 0);
		for (let i = 0; i < 20; i++) {
			vi.advanceTimersByTime(5_000);
			// Time for the connection's own pings to be answered.
			for (let j = 0; j < 20; j++) await real();
		}
		await until(() => bot.of('disconnected').length > 0);
		expect(bot.of('disconnected')[0].reconnect).toBe(true);
		expect(gateway.clients.size).toBe(1);
		vi.advanceTimersByTime(RESUME_MS + 1);
		await until(() => gateway.clients.size === 0);
	});
});

describe('what arrives before a token is known', () => {
	const send = (metadata: Metadata, bytes: Buffer) => {
		const raw = new Client(`127.0.0.1:${service.port}`, credentials.createInsecure());
		return new Promise<{ code: number }>((done) =>
			raw.makeUnaryRequest(
				'/slyng.bot.v1.Bot/SendMessage',
				(b: Buffer) => b,
				(b: Buffer) => b,
				bytes,
				metadata,
				(err) => done({ code: err?.code ?? 0 })
			)
		).finally(() => raw.close());
	};
	// Not a message at all: reading it fails.
	const broken = Buffer.from([0x0a, 0xff, 0xff]);

	it('is not read', async () => {
		expect((await send(meta('Bot wrong'), broken)).code).toBe(status.UNAUTHENTICATED);
		expect((await send(meta('Bot good'), broken)).code).toBe(status.INVALID_ARGUMENT);
	});

	it('is refused when compressed', async () => {
		const packed = new BotClient(`127.0.0.1:${service.port}`, credentials.createInsecure(), {
			'grpc.default_compression_algorithm': 2
		});
		const code = await new Promise((done) =>
			packed.ListServers({}, meta('Bot good'), (err: { code: number } | null) => done(err?.code))
		);
		packed.close();
		expect(code).toBe(status.UNIMPLEMENTED);
	});
});
