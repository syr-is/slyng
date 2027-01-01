import type { ConfigService } from '@nestjs/config';
import { stringToRecordId, WsOp } from '@slyng/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthService } from '../auth/auth.service';
import type { AuthedRequest } from '../auth/authed-request';
import type { MemberAccessService } from '../auth/member-access.service';
import type { UserRepository } from '../auth/user.repository';
import type { ChannelRepository } from '../channel/channel.repository';
import type { LiveKitService } from '../voice/livekit.service';
import type { VoiceStateRepository } from '../voice/voice.repository';
import { VoiceService } from '../voice/voice.service';
import { ChatGateway } from './chat.gateway';
import type { GatewayClient } from './connection';

const BOT = 'did:syr:bot';
const TEO = 'did:syr:teo';
const MAREN = 'did:syr:maren';
/** Which server each channel is on. */
const SERVERS: Record<string, string> = {
	'channel:a1': 'server:a',
	'channel:a2': 'server:a',
	'channel:b1': 'server:b'
};
type Event = { op: number; d: Record<string, unknown> };

/** Takes events like a bot's stream does. */
class FakeClient {
	open = true;
	waiting = false;
	events: Event[] = [];
	deliver = (event: Event) => void this.events.push(event);
	close = () => void (this.open = false);
	/** What was said about calls since the last time. */
	calls() {
		const said = this.events.filter((e) => e.op === WsOp.VOICE_STATE_UPDATE_BROADCAST);
		this.events = [];
		return said.map(({ d }) => [d.action, d.user_id, d.channel_id]);
	}
}

let gateway: ChatGateway;
let voice: VoiceService;
let rights: Record<string, { speak: boolean; muted: boolean; deafened: boolean } | null>;
const livekit = {
	setRights: vi.fn(async () => {}),
	removeParticipant: vi.fn(async () => {}),
	removeFromCalls: vi.fn(async () => {}),
	peopleIn: vi.fn(async () => new Map())
};

async function connect(token: string) {
	const client = new FakeClient();
	const asClient = client as unknown as GatewayClient;
	await gateway.handleConnection(asClient, { headers: {} } as AuthedRequest);
	gateway.handleMessage(asClient, { op: WsOp.IDENTIFY, d: { token } });
	await vi.waitFor(() => expect(client.events.some((e) => e.op === WsOp.READY)).toBe(true));
	gateway.handleMessage(asClient, {
		op: WsOp.SUBSCRIBE,
		d: { channel_ids: ['server:a', 'server:b'] }
	});
	await vi.waitFor(() => expect(client.events.some((e) => e.op === WsOp.SUBSCRIBED)).toBe(true));
	client.events = [];
	return client;
}
const settled = () => new Promise((done) => setTimeout(done, 5));
const say = async (client: FakeClient, d: Record<string, unknown>) => {
	gateway.handleMessage(client as unknown as GatewayClient, { op: WsOp.VOICE_STATE_UPDATE, d });
	await settled();
};
const join = (client: FakeClient, channel_id: string) => say(client, { channel_id, in_call: true });
const callsOf = (did: string) => voice.getUserStates(did).map((s) => s.channel_id);

beforeEach(() => {
	vi.clearAllMocks();
	rights = {};
	voice = new VoiceService(
		{
			create: async () => {},
			deleteWhere: async () => {},
			mergeWhere: async () => []
		} as unknown as VoiceStateRepository,
		{
			findById: async (id: string) => ({ server_id: stringToRecordId.decode(SERVERS[id]) })
		} as unknown as ChannelRepository,
		livekit as unknown as LiveKitService,
		{ get: () => '3' } as unknown as ConfigService
	);
	gateway = new ChatGateway(
		{ findOne: async () => null } as unknown as UserRepository,
		voice,
		{
			findBot: async (token: string) =>
				token.startsWith('Bot ') ? { did: BOT, token_id: token } : null,
			getSession: async (token: string) => ({ did: token, token_expires_at: '2099-01-01' })
		} as unknown as AuthService,
		{
			resolveServerId: async (id: string) => id,
			isAllowed: async () => true,
			callRights: async (_: string, id: string) =>
				id in rights ? rights[id] : { speak: true, muted: false, deafened: false }
		} as unknown as MemberAccessService,
		undefined,
		livekit as unknown as LiveKitService
	);
});

it('has someone come back if looking them up failed', async () => {
	const users = { findOne: () => Promise.reject(new Error('The database is busy')) };
	Object.assign(gateway, { users });
	const client = new FakeClient();
	const asClient = client as unknown as GatewayClient;
	await gateway.handleConnection(asClient, { headers: {} } as AuthedRequest);
	gateway.handleMessage(asClient, { op: WsOp.IDENTIFY, d: { token: 'Bot 1' } });
	await vi.waitFor(() => expect(client.open).toBe(false));
	expect(client.events).toEqual([]);
});

describe('calls of a bot', () => {
	it('end when it leaves in the same moment as it joins', async () => {
		const bot = await connect('Bot 1');
		const send = (d: object) =>
			gateway.handleMessage(bot as unknown as GatewayClient, { op: WsOp.VOICE_STATE_UPDATE, d });
		send({ channel_id: 'channel:a1', in_call: true });
		send({ channel_id: 'channel:a1', in_call: false });
		send({ channel_id: 'channel:a2', in_call: true });
		send({ channel_id: null });
		await settled();
		expect(callsOf(BOT)).toEqual([]);
	});

	it('say at once what it shows, and belong to the newest connection that does', async () => {
		const [old, fresh] = [await connect('Bot 1'), await connect('Bot 2')];
		const shows = { channel_id: 'channel:a1', in_call: true, self_mute: true, has_screen: true };
		await say(old, shows);
		expect(voice.getState(BOT, 'channel:a1')).toMatchObject({ self_mute: true, has_screen: true });
		await say(fresh, shows);
		await gateway.handleDisconnect(old as unknown as GatewayClient);
		expect(callsOf(BOT)).toEqual(['channel:a1']);
	});

	it('go on when the time of a token that was replaced is over', async () => {
		const [old, fresh] = [await connect('Bot 1'), await connect('Bot 2')];
		await join(old, 'channel:a1');
		await join(fresh, 'channel:b1');
		await gateway.letBotTokenEnd(BOT, 'Bot 1', 'replaced');
		expect(callsOf(BOT)).toEqual(['channel:b1']);
		expect(livekit.removeParticipant.mock.calls).toEqual([['channel:a1', BOT]]);
		expect([old.open, fresh.open]).toEqual([false, true]);
	});

	it('are several, each told in a way that apps from before understand', async () => {
		const [teo, bot] = [await connect(TEO), await connect('Bot 1')];
		await join(bot, 'channel:a1');
		await join(bot, 'channel:a2');
		await join(bot, 'channel:b1');
		expect(callsOf(BOT)).toEqual(['channel:a1', 'channel:a2', 'channel:b1']);
		// They take a `join` to mean leaving everywhere else.
		expect(teo.calls()).toEqual([
			['join', BOT, 'channel:a1'],
			['state_update', BOT, 'channel:a2'],
			['state_update', BOT, 'channel:b1']
		]);
		await say(bot, { channel_id: 'channel:a1', in_call: false });
		expect(callsOf(BOT)).toEqual(['channel:a2', 'channel:b1']);
		// And a `leave` too, so those on that server are said again.
		expect(teo.calls()).toEqual([
			['leave', BOT, 'channel:a1'],
			['state_update', BOT, 'channel:a2']
		]);
		await say(bot, { channel_id: null });
		expect(callsOf(BOT)).toEqual([]);
		expect(teo.calls()).toEqual([
			['leave', BOT, 'channel:a2'],
			['leave', BOT, 'channel:b1']
		]);
	});

	it('are one at a time for a bot from before 1.4', async () => {
		const bot = await connect('Bot 1');
		await say(bot, { channel_id: 'channel:a1' });
		await say(bot, { channel_id: 'channel:a2' });
		expect(callsOf(BOT)).toEqual(['channel:a2']);
	});

	it('end with the connection they were joined over, and no others', async () => {
		const [one, two] = [await connect('Bot 1'), await connect('Bot 2')];
		await join(one, 'channel:a1');
		await join(one, 'channel:b1');
		await join(two, 'channel:a2');
		const teo = await connect(TEO);
		await gateway.handleDisconnect(one as unknown as GatewayClient);
		expect(callsOf(BOT)).toEqual(['channel:a2']);
		expect(teo.calls()).toEqual([
			['leave', BOT, 'channel:a1'],
			['leave', BOT, 'channel:b1'],
			['state_update', BOT, 'channel:a2']
		]);
		// One that was still being joined doesn't stay behind.
		gateway.handleMessage(two as unknown as GatewayClient, {
			op: WsOp.VOICE_STATE_UPDATE,
			d: { channel_id: 'channel:b1', in_call: true }
		});
		await gateway.handleDisconnect(two as unknown as GatewayClient);
		await settled();
		expect(callsOf(BOT)).toEqual([]);
	});

	it('are muted on one server, and taken away one by one', async () => {
		const bot = await connect('Bot 1');
		for (const id of Object.keys(SERVERS)) await join(bot, id);
		livekit.setRights.mockClear();
		const muted = { speak: true, muted: true, deafened: false };
		rights = { 'channel:a1': muted, 'channel:a2': muted, 'channel:b1': muted };
		await gateway.moderateCall(BOT, 'server:a');
		expect(livekit.setRights.mock.calls).toEqual([
			['channel:a1', BOT, muted],
			['channel:a2', BOT, muted]
		]);
		expect(voice.getUserStates(BOT).map((s) => s.server_mute)).toEqual([true, true, false]);

		await gateway.evictFromCall(BOT, 'server:a', ['channel:a1']);
		expect(callsOf(BOT)).toEqual(['channel:a2', 'channel:b1']);
		expect(livekit.removeParticipant.mock.calls).toEqual([['channel:a1', BOT]]);
		await gateway.evictUserFromServer(BOT, 'server:a', ['channel:a1', 'channel:a2']);
		expect(callsOf(BOT)).toEqual(['channel:b1']);
		await gateway.leaveAllCalls(BOT);
		expect(callsOf(BOT)).toEqual([]);
	});

	it('stop at the limit, without a place in LiveKit', async () => {
		SERVERS['channel:a3'] = 'server:a';
		const bot = await connect('Bot 1');
		for (const id of ['channel:a1', 'channel:a2', 'channel:b1', 'channel:a3']) await join(bot, id);
		expect(callsOf(BOT)).toHaveLength(3);
		expect(livekit.removeFromCalls).toHaveBeenCalledWith(BOT, ['channel:a3']);
	});
});

describe('the call of a person', () => {
	it('is one, whatever their app says', async () => {
		const [teo, maren] = [await connect(TEO), await connect(MAREN)];
		await join(teo, 'channel:a1');
		await join(teo, 'channel:b1');
		expect(callsOf(TEO)).toEqual(['channel:b1']);
		expect(maren.calls()).toEqual([
			['join', TEO, 'channel:a1'],
			['leave', TEO, 'channel:a1'],
			['join', TEO, 'channel:b1']
		]);
		const second = await connect(TEO);
		await Promise.all([join(teo, 'channel:a1'), join(second, 'channel:a2')]);
		expect(callsOf(TEO)).toHaveLength(1);
	});

	it('moves to another window, which the first one can not undo', async () => {
		const [first, second] = [await connect(TEO), await connect(TEO)];
		const app = { self_mute: false, self_deaf: false, has_camera: false, has_screen: false };
		await say(first, { channel_id: 'channel:a1', ...app });
		await say(second, { channel_id: 'channel:b1', ...app });
		expect(livekit.removeFromCalls.mock.calls).toEqual([[TEO, ['channel:a1']]]);
		await say(first, { channel_id: 'channel:a1', has_camera: false, has_screen: false });
		await say(first, { channel_id: null });
		expect(callsOf(TEO)).toEqual(['channel:b1']);
		await say(second, { channel_id: null });
		expect(callsOf(TEO)).toEqual([]);
		// Switching in one window, the app hangs up by itself.
		livekit.removeFromCalls.mockClear();
		await say(second, { channel_id: 'channel:a1', ...app });
		await say(second, { channel_id: 'channel:b1', ...app });
		expect(livekit.removeFromCalls).not.toHaveBeenCalled();
		// Once that window is gone, any other may end what is left.
		await gateway.handleDisconnect(second as unknown as GatewayClient);
		await say(first, { channel_id: null });
		expect(callsOf(TEO)).toEqual([]);
	});

	it('outlasts one of their windows', async () => {
		const [teo, second] = [await connect(TEO), await connect(TEO)];
		await join(teo, 'channel:a1');
		await gateway.handleDisconnect(teo as unknown as GatewayClient);
		expect(callsOf(TEO)).toEqual(['channel:a1']);
		await gateway.handleDisconnect(second as unknown as GatewayClient);
		expect(callsOf(TEO)).toEqual([]);
	});
});
