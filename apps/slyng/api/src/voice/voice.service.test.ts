import type { ConfigService } from '@nestjs/config';
import { stringToRecordId } from '@slyng/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelRepository } from '../channel/channel.repository';
import type { LiveKitService } from './livekit.service';
import { TooManyCalls } from './too-many-calls';
import type { VoiceStateRepository, VoiceStateRow } from './voice.repository';
import { VoiceService } from './voice.service';

const TEO = 'did:syr:teo';
const BOT = 'did:syr:bot';
const FREE = { server_mute: false, server_deaf: false };
const channel = (name: string) => `channel:${name}`;

/** Keeps rows, and takes its time about it. */
class Rows {
	rows: VoiceStateRow[] = [];
	private matches = (row: VoiceStateRow, filters: Record<string, unknown>) =>
		Object.entries(filters).every(([key, value]) => String(row[key]) === String(value));
	create = async (row: VoiceStateRow) => {
		await new Promise((done) => setTimeout(done, Math.random() * 3));
		this.rows.push(row);
		return row;
	};
	deleteWhere = async (filters: Record<string, unknown>) => {
		await new Promise((done) => setTimeout(done, Math.random() * 3));
		this.rows = this.rows.filter((row) => !this.matches(row, filters));
	};
	mergeWhere = async (filters: Record<string, unknown>, data: Partial<VoiceStateRow>) =>
		this.rows.filter((row) => this.matches(row, filters)).map((row) => Object.assign(row, data));
	findMany = async () => [...this.rows];
}

let rows: Rows;
/** Channel → who LiveKit says is there. */
let inLiveKit: Record<string, string[]>;
let voice: VoiceService;

const start = (max?: string) =>
	new VoiceService(
		rows as unknown as VoiceStateRepository,
		{
			findById: async (id: string) =>
				id === channel('none') ? null : { server_id: stringToRecordId.decode('server:a') }
		} as unknown as ChannelRepository,
		{
			peopleIn: async (ids: string[]) =>
				new Map(ids.map((id) => [id, (inLiveKit[id] ?? []).map((identity) => ({ identity }))]))
		} as unknown as LiveKitService,
		{ get: () => max } as unknown as ConfigService
	);
const person = (name: string) => voice.join(TEO, channel(name), '', FREE);
const line = {};
const bot = (name: string, by: object = line, beside = true) =>
	voice.join(BOT, channel(name), '', FREE, { by, beside });
const callsOf = (who: string) => voice.getUserStates(who).map((s) => s.channel_id.slice(8));
const saved = (who: string) =>
	rows.rows.filter((r) => r.user_id === who).map((r) => String(r.channel_id).slice(8));

beforeEach(() => {
	vi.useRealTimers();
	rows = new Rows();
	inLiveKit = {};
	voice = start();
});

describe('a person', () => {
	it('is in one call at a time, and it says which one ended', async () => {
		await person('a');
		const { left } = await person('b');
		expect(left.map((s) => s.channel_id)).toEqual([channel('a')]);
		expect(callsOf(TEO)).toEqual(['b']);
		expect(saved(TEO)).toEqual(['b']);
		expect(voice.getChannelUsers(channel('a'))).toEqual([]);
	});

	it('ends up in one call however many they join at once', async () => {
		const all = await Promise.all(['a', 'b', 'c', 'd'].map(person));
		expect(callsOf(TEO)).toEqual(['d']);
		expect(saved(TEO)).toEqual(['d']);
		// Each but the last was told to have ended, once.
		const left = all.flatMap((joined) => joined.left.map((s) => s.channel_id.slice(8)));
		expect(left.sort()).toEqual(['a', 'b', 'c']);
	});

	it('stays where they are if the next channel does not exist', async () => {
		await person('a');
		await expect(person('none')).rejects.toThrow('Channel not found');
		expect(callsOf(TEO)).toEqual(['a']);
	});
});

describe('a bot', () => {
	it('is in several calls, and once in each', async () => {
		await Promise.all(['a', 'b', 'c', 'a'].map((name) => bot(name)));
		expect(callsOf(BOT).sort()).toEqual(['a', 'b', 'c']);
		expect(saved(BOT).sort()).toEqual(['a', 'b', 'c']);
		expect(Object.keys(voice.getByServer('server:a')).sort()).toEqual(['a', 'b', 'c'].map(channel));
	});

	it('leaves the earlier one if it does not know about several', async () => {
		await bot('a', line, false);
		const { left } = await bot('b', line, false);
		expect(left.map((s) => s.channel_id)).toEqual([channel('a')]);
		expect(callsOf(BOT)).toEqual(['b']);
	});

	it('changes one call at a time', async () => {
		await bot('a');
		await bot('b');
		await voice.updateState(BOT, channel('a'), true, false);
		voice.updateVideoState(BOT, channel('b'), false, true);
		voice.setModerated(BOT, channel('b'), { server_mute: true, server_deaf: false });
		expect(voice.getState(BOT, channel('a'))).toMatchObject({
			self_mute: true,
			has_screen: false,
			server_mute: false
		});
		expect(voice.getState(BOT, channel('b'))).toMatchObject({
			self_mute: false,
			has_screen: true,
			server_mute: true
		});
		expect(rows.rows.map((r) => r.self_mute)).toEqual([true, false]);
		await voice.leave(BOT, { channelIds: [channel('a')] });
		expect(callsOf(BOT)).toEqual(['b']);
		expect(saved(BOT)).toEqual(['b']);
	});

	it('loses what belonged to a connection, and all of it', async () => {
		const [one, two] = [{}, {}];
		await bot('a', one);
		await bot('b', one);
		await bot('c', two);
		// Taken over by the other one.
		await bot('b', two);
		const left = await voice.leave(BOT, { by: one });
		expect(left.map((s) => s.channel_id)).toEqual([channel('a')]);
		expect(callsOf(BOT).sort()).toEqual(['b', 'c']);
		await voice.leave(BOT, { by: two });
		expect(callsOf(BOT)).toEqual([]);
		expect(saved(BOT)).toEqual([]);
	});

	it('can not join more than the site allows', async () => {
		voice = start('2');
		await bot('a');
		await bot('b');
		await expect(bot('c')).rejects.toBeInstanceOf(TooManyCalls);
		expect(callsOf(BOT)).toEqual(['a', 'b']);
		// Back into one it is in, or after leaving one.
		await bot('b');
		await voice.leave(BOT, { channelIds: [channel('a')] });
		await bot('c');
		expect(callsOf(BOT)).toEqual(['b', 'c']);
		expect(start().maxBotCalls).toBe(25);
		expect(start('nonsense').maxBotCalls).toBe(25);
	});
});

describe('the way in for a bot', () => {
	it('is refused past the limit, also when it asks for many at once', async () => {
		voice = start('2');
		const asked = await Promise.allSettled(
			['a', 'b', 'c'].map((name) => voice.admitBot(BOT, channel(name)))
		);
		expect(asked.map((a) => a.status)).toEqual(['fulfilled', 'fulfilled', 'rejected']);
		expect((asked[2] as PromiseRejectedResult).reason.getResponse()).toMatchObject({
			statusCode: 409,
			code: 'too_many_calls'
		});
		// For getting back into one it has.
		await voice.admitBot(BOT, channel('a'));
	});

	it('opens again once a call is left', async () => {
		voice = start('1');
		await voice.admitBot(BOT, channel('a'));
		await bot('a');
		await expect(voice.admitBot(BOT, channel('b'))).rejects.toBeInstanceOf(TooManyCalls);
		await voice.leave(BOT);
		await voice.admitBot(BOT, channel('b'));
	});

	it('counts calls that the bot kept quiet about', async () => {
		voice = start('1');
		await voice.admitBot(BOT, channel('a'));
		inLiveKit[channel('a')] = [BOT];
		vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000);
		await expect(voice.admitBot(BOT, channel('b'))).rejects.toBeInstanceOf(TooManyCalls);
		inLiveKit = {};
		await voice.admitBot(BOT, channel('b'));
		vi.restoreAllMocks();
	});
});

describe('after a restart', () => {
	it('finds all calls of a bot again, and the last of a person', async () => {
		await person('a');
		await bot('a');
		await bot('b');
		// Should never be there, but a person isn't in two calls because of it.
		rows.rows.unshift({ ...rows.rows[0], channel_id: stringToRecordId.decode('channel:z') });
		rows.rows[0].joined_at = new Date(0);
		voice = start();
		await voice.loadFromDb();
		expect(callsOf(TEO)).toEqual(['a']);
		expect(callsOf(BOT)).toEqual(['a', 'b']);
		// They belong to the connection that comes back.
		await voice.leave(BOT, { by: {} });
		expect(callsOf(BOT)).toEqual([]);
	});

	it('takes rows from 1.4.0, and clears what is left of them', async () => {
		const row = { user_id: BOT, channel_id: stringToRecordId.decode('channel:old') };
		rows.rows.push(row as unknown as VoiceStateRow);
		await bot('a');
		await bot('b');
		expect(saved(BOT).sort()).toEqual(['a', 'b']);
	});
});
