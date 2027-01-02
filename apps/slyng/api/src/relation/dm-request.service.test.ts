import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RecordId } from 'surrealdb';
import { REQUESTS_PER_HOUR, WsOp, stringToRecordId, type DmState } from '@slyng/types';
import type { ChannelParticipantRow, ChannelRow } from '../channel/channel.repository';
import { DmRequestService } from './dm-request.service';

const MAREN = 'did:syr:maren';
const TEO = 'did:syr:teo';
const BOT = 'did:syr:bot';
const enc = (id: RecordId) => stringToRecordId.encode(id);

function setup() {
	const channels: ChannelRow[] = [];
	const sides: ChannelParticipantRow[] = [];
	const friends = new Set<string>();
	const servers: Record<string, string[]> = {};
	const sent: { to: string; op: number; state?: DmState }[] = [];
	const blocked = { now: false };
	const hungUp: string[] = [];
	const strangers = new Set<string>();
	const pair = (a: string, b: string) => [a, b].sort().join(' ');

	const channelRepo = {
		findById: async (id: string) => channels.find((c) => enc(c.id) === id) ?? null,
		findDirect: async (a: string, b: string) => channels.filter((c) => c.dm_pair === pair(a, b)),
		createDirect: async (from: string, to: string, state: DmState) => {
			// Long enough for two callers to both find nothing first.
			await new Promise((r) => setTimeout(r, 1));
			if (channels.some((c) => c.dm_pair === pair(from, to))) throw new Error('already there');
			const id = new RecordId('channel', `c${channels.length}`);
			const row = { id, type: 'direct', dm_pair: pair(from, to) } as unknown as ChannelRow;
			channels.push(row);
			for (const [user_id, own] of [
				[from, undefined],
				[to, state]
			] as const) {
				const side = { id: new RecordId('p', sides.length), channel_id: id, user_id, state: own };
				sides.push(side as unknown as ChannelParticipantRow);
			}
			return row;
		}
	};
	const participantRepo = {
		findMany: async ({ channel_id }: { channel_id: RecordId }) =>
			sides.filter((s) => enc(s.channel_id) === enc(channel_id)).map((s) => ({ ...s })),
		findById: async (id: RecordId) => sides.find((s) => s.id === id) ?? null,
		merge: async (id: RecordId, data: object) =>
			Object.assign(sides.find((s) => s.id === id) as object, data),
		countRequests: async (did: string, since: Date) =>
			sides.filter((s) => s.requested_by === did && (s.requested_at as Date) > since).length
	};
	const mayMeet = async (a: string, b: string) =>
		![a, b].includes(BOT) || (!strangers.has(a) && !strangers.has(b));
	const service = new DmRequestService(
		channelRepo as never,
		participantRepo as never,
		{
			areFriends: async (a: string, b: string) => friends.has(pair(a, b)),
			mayMeet,
			isBlockedByEither: async () => blocked.now,
			canDM: async (from: string, to: string) => {
				if (blocked.now) return { allowed: false, reason: 'blocked' };
				return (await mayMeet(from, to)) ? { allowed: true } : { allowed: false, reason: 'sandbox' };
			},
			friendsInCommon: async () => []
		} as never,
		{
			findMany: async ({ user_id }: { user_id: string }) =>
				(servers[user_id] ?? []).map((id) => ({ server_id: new RecordId('server', id) }))
		} as never,
		{ findByIds: async (ids: RecordId[]) => ids.map((id) => ({ name: String(id.id) })) } as never,
		{
			findOne: async ({ did }: { did: string }) => (did.startsWith(BOT) ? { did } : null)
		} as never,
		{
			emitToUser: (to: string, { op, d }: { op: number; d: { state?: DmState } }) =>
				sent.push({ to, op, state: d.state }),
			hangUp: async (did: string) => void hungUp.push(did)
		} as never
	);

	const say = async (channel: ChannelRow, who: string) => {
		const before = { ...channel };
		await service.admit(before, who);
		channel.last_message_at = new Date();
		await service.sent(before, who);
	};
	const stateOf = (channel: ChannelRow, did: string) =>
		sides.find((s) => enc(s.channel_id) === enc(channel.id) && s.user_id === did)?.state ??
		'accepted';
	return {
		service,
		channels,
		sides,
		friends,
		servers,
		sent,
		blocked,
		hungUp,
		strangers,
		pair,
		say,
		stateOf
	};
}

describe('message requests', () => {
	let t: ReturnType<typeof setup>;
	beforeEach(() => {
		vi.useRealTimers();
		t = setup();
	});
	const heard = (did: string) => t.sent.filter((e) => e.to === did);

	it('makes a request of what a stranger sends, once there is a message', async () => {
		const dm = await t.service.open(TEO, MAREN);
		expect([t.stateOf(dm, TEO), t.stateOf(dm, MAREN)]).toEqual(['accepted', 'request']);
		expect(heard(MAREN)).toEqual([]);
		await t.say(dm, TEO);
		await t.say(dm, TEO);
		expect(heard(MAREN)).toEqual([
			{ to: MAREN, op: WsOp.DM_CHANNEL_CREATE, state: undefined },
			{ to: MAREN, op: WsOp.DM_REQUEST_UPDATE, state: 'request' }
		]);
	});

	it('lets friends straight through, and accepts when people become friends', async () => {
		const pending = await t.service.open(TEO, MAREN);
		await t.service.befriended(MAREN, TEO);
		expect(t.stateOf(pending, MAREN)).toBe('accepted');

		t = setup();
		t.friends.add(t.pair(TEO, MAREN));
		expect(t.stateOf(await t.service.open(TEO, MAREN), MAREN)).toBe('accepted');
	});

	it('accepts by replying', async () => {
		const dm = await t.service.open(TEO, MAREN);
		await t.say(dm, TEO);
		await t.say(dm, MAREN);
		expect(t.stateOf(dm, MAREN)).toBe('accepted');
		expect(heard(TEO).at(-1)).toMatchObject({ op: WsOp.DM_REQUEST_UPDATE, state: 'accepted' });
	});

	it('keeps a declined request away, and tells the sender nothing', async () => {
		const dm = await t.service.open(TEO, MAREN);
		await t.say(dm, TEO);
		const before = heard(TEO).length;
		await t.service.answer(enc(dm.id), MAREN, 'decline');
		t.sent.length = 0;
		await t.say(dm, TEO);
		await t.service.open(TEO, MAREN);
		expect(t.stateOf(dm, MAREN)).toBe('declined');
		expect(t.sent).toEqual([]);
		expect(before).toBe(1);

		// Looking for them again is how to get it back.
		await t.service.open(MAREN, TEO);
		expect(t.stateOf(dm, MAREN)).toBe('request');
	});

	it('only takes an answer from whoever received it', async () => {
		const dm = await t.service.open(TEO, MAREN);
		await expect(t.service.answer(enc(dm.id), TEO, 'accept')).rejects.toThrow();
		await expect(t.service.answer(enc(dm.id), 'did:syr:sam', 'accept')).rejects.toThrow();
		expect(t.stateOf(dm, MAREN)).toBe('request');
	});

	it('makes one conversation when both open it at the same moment', async () => {
		const [a, b] = await Promise.all([t.service.open(TEO, MAREN), t.service.open(MAREN, TEO)]);
		expect(a).toBe(b);
		expect(t.channels).toHaveLength(1);
		expect([t.stateOf(a, TEO), t.stateOf(a, MAREN)]).toEqual(['accepted', 'accepted']);
	});

	it('declines on a block, and refuses what a blocked person sends', async () => {
		const dm = await t.service.open(TEO, MAREN);
		await t.say(dm, TEO);
		await t.service.blocked(MAREN, TEO);
		expect(t.stateOf(dm, MAREN)).toBe('declined');
		expect(t.hungUp).toEqual([MAREN, TEO]);
		t.blocked.now = true;
		await expect(t.service.admit(dm, TEO)).rejects.toThrow('cannot message');
		await expect(t.service.admitEdit(dm, TEO)).rejects.toThrow('cannot message');
		await expect(t.service.admitEdit(dm, MAREN)).rejects.toThrow('cannot message');
	});

	it('limits new requests, even in a burst, but not writing again', async () => {
		const dms = await Promise.all(
			Array.from({ length: REQUESTS_PER_HOUR + 5 }, (_, i) => t.service.open(TEO, `did:syr:${i}`))
		);
		const results = await Promise.allSettled(dms.map((dm) => t.say(dm, TEO)));
		const refused = results.filter((r) => r.status === 'rejected');
		expect(refused).toHaveLength(5);
		expect(refused[0]).toMatchObject({ reason: { status: 429 } });
		await t.say(dms[0], TEO);

		for (const s of t.sides) if (s.requested_at) s.requested_at = new Date(Date.now() - 3.7e6);
		await t.say(dms[results.findIndex((r) => r.status === 'rejected')], TEO);
	});

	it('lets a bot write first only where it shares a server, as a request', async () => {
		await expect(t.service.open(BOT, MAREN)).rejects.toThrow('share a server');
		t.servers[BOT] = t.servers[MAREN] = ['repair'];
		const dm = await t.service.open(BOT, MAREN);
		expect(t.stateOf(dm, MAREN)).toBe('request');
		await t.say(dm, BOT);

		t.servers[BOT] = [];
		await expect(t.service.admit(dm, BOT)).rejects.toThrow('share a server');
		await t.service.replied(enc(dm.id), MAREN);
		await t.say(dm, BOT);
	});

	it('is not possible with a sandbox somebody else tries out, in either direction', async () => {
		t.servers[BOT] = t.servers[MAREN] = ['repair'];
		const dm = await t.service.open(MAREN, BOT);
		t.strangers.add(MAREN);
		await expect(t.service.open(MAREN, BOT)).rejects.toThrow('sandbox');
		await expect(t.service.open(BOT, MAREN)).rejects.toThrow('sandbox');
		await expect(t.say(dm, MAREN)).rejects.toThrow('sandbox');
		await expect(t.say(dm, BOT)).rejects.toThrow('sandbox');
	});

	it('is never a request to a bot, which may then answer', async () => {
		const dm = await t.service.open(MAREN, BOT);
		expect(t.stateOf(dm, BOT)).toBe('accepted');
		await t.say(dm, MAREN);
		expect(await t.service.open(BOT, MAREN)).toBe(dm);
		await t.say(dm, BOT);
	});
});
