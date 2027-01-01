import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCallKeyPair, STREAM_TOPICS } from '@slyng/call-keys';
import type { RtpPacket } from 'werift';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Call, type VideoOptions } from '../../src/voice/call';
import * as ffmpegs from '../../src/voice/ffmpeg';
import { FrameCrypto, isKeyframe } from '../../src/voice/frame-crypto';
import { Broadcast, type PlayOptions } from '../../src/voice/player';

/** ffmpeg is the real one, but we count. */
const running = { encoders: 0, started: 0, sources: 0 };
vi.mock('../../src/voice/ffmpeg', async (original) => {
	const actual = await original<typeof ffmpegs>();
	return {
		...actual,
		runEncoder(...args: Parameters<typeof actual.runEncoder>) {
			const encoder = actual.runEncoder(...args);
			running.encoders++;
			running.started++;
			return { ...encoder, kill: () => (running.encoders--, encoder.kill()) };
		},
		runFfmpeg(...args: Parameters<typeof actual.runFfmpeg>) {
			running.sources++;
			return actual.runFfmpeg(...args);
		}
	};
});

interface Seen {
	call: Call;
	/** Encoded pictures as they came to this call. */
	frames: Buffer[];
	pictures: VideoOptions[];
	packets: RtpPacket[];
	sounds: number;
	told: { topic: string; message: Record<string, unknown> }[];
	/** What `sendRtp` does, and whether writing works at all. */
	network: { send: () => Promise<void>; broken: boolean };
	key: Uint8Array;
}

/** A real call with its own key, that isn't connected to anything. */
async function enter(name: string): Promise<Seen> {
	const Made = Call as unknown as new (...args: unknown[]) => Call;
	const call = new Made(`channel:${name}`, await createCallKeyPair(), async () => ({}));
	const key = crypto.getRandomValues(new Uint8Array(32));
	const seen: Seen = {
		call,
		frames: [],
		pictures: [],
		packets: [],
		sounds: 0,
		told: [],
		network: { send: async () => {}, broken: false },
		key
	};
	const inside = call as unknown as {
		livekit: object;
		crypto: FrameCrypto;
		state: string;
		tell(to: string | null, topic: string, message: object): void;
	};
	inside.state = 'connected';
	inside.crypto.setOwnKey({ epoch: 1, bytes: key } as never);
	inside.livekit = {
		publish: async () => ({
			onKeyFrameRequest: { subscribe() {} },
			sendRtp: (packet: RtpPacket) => {
				seen.packets.push(packet);
				return seen.network.send();
			}
		}),
		unpublish: async () => {},
		isWatched: () => true,
		sidOf: () => 'sid',
		close() {}
	};
	inside.tell = (_, topic, message) =>
		void seen.told.push({ topic, message: message as Record<string, unknown> });
	const { publishVideo, publishAudio } = call;
	call.publishVideo = async (options) => {
		seen.pictures.push(options);
		const output = await publishVideo.call(call, options);
		return {
			...output,
			write(data, time) {
				if (seen.network.broken) throw new Error('no');
				seen.frames.push(Buffer.from(data));
				output.write(data, time);
			}
		};
	};
	call.publishAudio = async (options) => {
		const output = await publishAudio.call(call, options);
		return { ...output, write: (data, time) => (seen.sounds++, output.write(data, time)) };
	};
	return seen;
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const code = (code: string) => expect.objectContaining({ code });
let dir: string;
let film: string;
let other: string;
const options: PlayOptions = { allowFiles: true, height: 180, bitrate: 200_000 };
let broadcasts: Broadcast[];
let calls: Seen[];

const broadcast = () => {
	const made = new Broadcast();
	broadcasts.push(made);
	return made;
};
const inCalls = async (...names: string[]) => {
	const made = await Promise.all(names.map(enter));
	calls.push(...made);
	return made;
};
/** Something new arrives there. */
const goesOn = async (seen: Seen, goes = true) => {
	const [frames, sounds] = [seen.frames.length, seen.sounds];
	await wait(500);
	expect(seen.frames.length > frames + 5, 'pictures').toBe(goes);
	expect(seen.sounds > sounds + 10, 'sound').toBe(goes);
};

beforeAll(() => {
	dir = mkdtempSync(join(tmpdir(), 'slyng-broadcast-'));
	film = join(dir, 'film.mp4');
	other = join(dir, 'other.mp4');
	for (const [file, source] of [
		[film, 'testsrc2=size=320x180:rate=30:duration=30'],
		[other, 'smptebars=size=320x180:rate=30:duration=30']
	]) {
		execFileSync('ffmpeg', [
			...['-loglevel', 'error', '-f', 'lavfi', '-i', source, '-f', 'lavfi'],
			...['-i', 'sine=duration=30', '-c:v', 'libx264', '-preset', 'ultrafast'],
			...['-pix_fmt', 'yuv420p', '-g', '30', '-c:a', 'aac', file]
		]);
	}
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
	broadcasts = [];
	calls = [];
	Object.assign(running, { encoders: 0, started: 0, sources: 0 });
});
afterEach(async () => {
	for (const one of broadcasts) await one.stop();
	for (const { call } of calls) call.leave();
	expect(running.encoders).toBe(0);
});

describe('a broadcast', { timeout: 20_000, retry: process.env.CI ? 2 : 0 }, () => {
	it('is read and encoded once for all its calls', async () => {
		const [a, b, c] = await inCalls('a', 'b', 'c');
		const tv = broadcast();
		for (const { call } of [a, b, c]) tv.attach(call);
		const video = [
			{ codec: 'vp8' as const, height: 180, bitrate: 200_000 },
			{ codec: 'h264' as const, height: 180, bitrate: 200_000 }
		];
		await tv.play(film, { allowFiles: true, video });
		await wait(600);
		expect(running).toEqual({ encoders: 2, started: 2, sources: 1 });
		expect(a.frames.length).toBeGreaterThan(20);
		// The very same pictures.
		for (const { frames } of [b, c]) {
			expect(frames.slice(0, 20)).toEqual(a.frames.slice(0, 20));
		}
		for (const seen of [a, b, c]) await goesOn(seen);
		expect(tv.calls).toEqual([a.call, b.call, c.call]);
	});

	it('is not what two calls with the same file get', async () => {
		const [a, b] = await inCalls('a', 'b');
		await Promise.all([a.call.play(film, options), b.call.play(film, options)]);
		expect(running).toMatchObject({ encoders: 2, sources: 2 });
		b.call.seek(20_000);
		a.call.pause();
		await wait(500);
		expect(a.call.playerState).toBe('paused');
		expect(a.call.position).toBeLessThan(5_000);
		expect(b.call.position).toBeGreaterThan(20_000);
		await goesOn(a, false);
		await goesOn(b);
		await a.call.stop();
		await goesOn(b);
	});

	it('is sealed for each call with its own key, numbers and nonces', async () => {
		const [a, b] = await inCalls('a', 'b');
		const tv = broadcast();
		tv.attach(a.call);
		tv.attach(b.call);
		await tv.play(film, { ...options, audioOnly: true });
		await wait(400);
		const count = Math.min(a.packets.length, b.packets.length);
		expect(count).toBeGreaterThan(10);
		const opens = (seen: Seen, packet: RtpPacket) => {
			const reader = new FrameCrypto();
			reader.setKey('bot', { epoch: 1, bytes: seen.key } as never);
			return reader.decrypt('bot', 'audio', packet.payload);
		};
		for (let i = 0; i < count; i++) {
			const [one, two] = [a.packets[i], b.packets[i]];
			const clear = opens(a, one);
			expect(clear).not.toBeNull();
			expect(opens(b, two)).toEqual(clear);
			expect(opens(a, two)).toBeNull();
			expect(opens(b, one)).toBeNull();
			expect(one).not.toBe(two);
			expect(one.header).not.toBe(two.header);
			expect(one.payload.subarray(-14, -2)).not.toEqual(two.payload.subarray(-14, -2));
		}
	});

	it('starts with a keyframe for a call that comes later, and asks for none', async () => {
		const [a, b, c] = await inCalls('a', 'b', 'c');
		const tv = broadcast();
		tv.attach(a.call);
		await tv.play(film, options);
		await wait(300);
		tv.attach(b.call);
		tv.attach(c.call);
		await vi.waitFor(() => expect(c.frames.length).toBeGreaterThan(3), 4000);
		expect(running.started).toBe(1);
		for (const { frames } of [b, c]) {
			expect(isKeyframe(frames[0])).toBe(true);
			expect(a.frames.findIndex((f) => f.equals(frames[0]))).toBeGreaterThan(5);
		}
	});

	it('encodes what anyone watches in any call, and says when that changes', async () => {
		const [a, b] = await inCalls('a', 'b');
		const tv = broadcast();
		const viewers: [Call, boolean][] = [];
		tv.on('viewers', ({ call, watching }) => viewers.push([call, watching]));
		tv.attach(a.call);
		tv.attach(b.call);
		await tv.play(film, options);
		for (const { pictures } of [a, b]) pictures[0].onWatched!(true);
		a.pictures[0].onWatched!(false);
		expect(running.encoders).toBe(1);
		await wait(100);
		const count = a.frames.length;
		await goesOn(b);
		// Nor is it encrypted and sent for nobody.
		expect(a.frames).toHaveLength(count);
		b.pictures[0].onWatched!(false);
		expect(running.encoders).toBe(0);
		expect(tv.isWatched()).toBe(false);
		// That is all that happens by itself.
		const at = tv.position;
		await wait(300);
		expect(tv.state).toBe('playing');
		expect(tv.position).toBeGreaterThan(at + 200);
		b.pictures[0].onWatched!(true);
		await vi.waitFor(() => expect(running.encoders).toBe(1));
		expect(viewers).toEqual([
			[a.call, true],
			[b.call, true],
			[a.call, false],
			[b.call, false],
			[b.call, true]
		]);
		expect([tv.isWatched(a.call), tv.isWatched(b.call)]).toEqual([false, true]);
	});

	it('keeps trouble in one call away from the others', async () => {
		const [fine, slow, broken, leaving] = await inCalls('a', 'b', 'c', 'd');
		const tv = broadcast();
		const gone: unknown[] = [];
		tv.on('detached', (call, error) => gone.push(call, error?.code));
		for (const { call } of [slow, broken, leaving, fine]) tv.attach(call);
		slow.network.send = () => new Promise(() => {});
		broken.network.broken = true;
		await tv.play(film, { ...options, height: 720, bitrate: 8_000_000 });
		await goesOn(fine);
		leaving.call.leave();
		expect(gone).toEqual([leaving.call, 'left']);
		fine.packets = [];
		await wait(3000);
		await goesOn(fine);
		// It gave up on that many, and holds no more than that.
		expect(slow.frames.length).toBeGreaterThan(60);
		expect(slow.packets.length).toBeLessThan(2200);
		expect(tv.state).toBe('playing');
		broken.network.broken = false;
		await vi.waitFor(() => expect(broken.frames.length).toBeGreaterThan(3), 4000);
		expect(isKeyframe(broken.frames[0])).toBe(true);
	});

	it('pauses in one call only, which comes back to where the others are', async () => {
		const [a, b] = await inCalls('a', 'b');
		const tv = broadcast();
		tv.attach(a.call);
		tv.attach(b.call);
		await tv.play(film, options);
		await wait(300);
		a.call.pause();
		expect([a.call.playerState, b.call.playerState, tv.state]).toEqual([
			'paused',
			'playing',
			'playing'
		]);
		// It stands still, which takes about one picture a second.
		const paused = a.frames.length;
		await wait(1500);
		expect(a.frames.length - paused).toBeGreaterThan(0);
		expect(a.frames.length - paused).toBeLessThan(5);
		expect(isKeyframe(a.frames[paused])).toBe(true);
		expect(b.frames.some((f) => f.equals(a.frames[paused]))).toBe(false);
		await goesOn(b);
		const before = a.frames.length;
		a.call.resume();
		await vi.waitFor(() => expect(a.frames.length).toBeGreaterThan(before + 5), 4000);
		const first = a.frames.slice(before).find((f) => b.frames.some((other) => other.equals(f)));
		expect(first && isKeyframe(first)).toBe(true);
		expect(Math.abs(a.call.position - tv.position)).toBeLessThan(5);
		// One for everybody, and one for the picture that stood still.
		expect(running.started).toBe(2);

		expect(a.call.canSeek).toBe(false);
		expect(() => a.call.seek(1000)).toThrow(code('shared'));
		expect(() => a.call.seek(1000)).toThrow('call.play(source, { start })');
		expect(running.sources).toBe(1);
		await goesOn(b);
	});

	it('lets a call go its own way and come back, or to another broadcast', async () => {
		const [a, b] = await inCalls('a', 'b');
		const [one, two] = [broadcast(), broadcast()];
		one.attach(a.call);
		one.attach(b.call);
		await Promise.all([one.play(film, options), two.play(other, options)]);
		// Nobody is there, so it is only read.
		expect(running).toMatchObject({ encoders: 1, sources: 2 });

		await a.call.play(film, { ...options, start: one.position + 10_000 });
		expect(one.calls).toEqual([b.call]);
		expect(a.call.broadcast).toBeNull();
		expect(a.call.position).toBeGreaterThan(one.position + 9_000);
		a.call.seek(0);
		await goesOn(b);
		expect(one.position).toBeGreaterThan(300);

		two.attach(a.call);
		expect(a.call.broadcast).toBe(two);
		// Its own player had nowhere else to go.
		expect(a.call.player.state).toBe('idle');
		await vi.waitFor(() => expect(running.encoders).toBe(2), 4000);
		await wait(2200);
		await goesOn(a);
		one.attach(a.call);
		expect(two.calls).toEqual([]);
		await vi.waitFor(() => expect(running.encoders).toBe(1));
		await wait(2200);
		await goesOn(a);
		await a.call.stop();
		expect(one.calls).toEqual([b.call]);
		await goesOn(b);
	});

	it('is controlled from anywhere, and its calls follow', async () => {
		const tv = broadcast();
		// What a command in another channel, a button or a website would do.
		const master = {
			pause: () => tv.pause(),
			resume: () => tv.resume(),
			seek: (ms: number) => tv.seek(ms),
			put: (source: string) => tv.play(source, options)
		};
		const said: unknown[] = [];
		tv.on('playing', () => said.push('playing'));
		tv.on('paused', () => said.push('paused'));
		tv.on('seeked', (to) => said.push(['seeked', to]));
		tv.on('sourceChange', (source) => said.push(['source', source]));
		await master.put(film);
		expect(tv.canSeek && tv.canPause).toBe(true);
		expect(running.encoders).toBe(0);

		const [a, b, alone] = await inCalls('a', 'b', 'c');
		tv.attach(a.call);
		tv.attach(b.call);
		await alone.call.play(film, options);
		await vi.waitFor(() => expect(b.frames.length).toBeGreaterThan(3), 4000);
		master.pause();
		await goesOn(a, false);
		await goesOn(b, false);
		await goesOn(alone);
		master.seek(15_000);
		master.resume();
		await new Promise<void>((done) => tv.once('playing', done));
		for (const { call } of [a, b]) expect(call.position).toBeGreaterThanOrEqual(15_000);
		expect(alone.call.position).toBeLessThan(10_000);
		// The call it may have been started from ends, and it doesn't.
		a.call.leave();
		await goesOn(b);
		await master.put(other);
		await goesOn(b);
		await goesOn(alone);
		expect(tv.source).toBe(other);
		await tv.stop();
		expect(said).toEqual([
			['source', film],
			'playing',
			'paused',
			['seeked', 15_000],
			'playing',
			['source', other],
			'playing',
			['source', null]
		]);
		expect(tv.calls).toEqual([b.call]);
		expect(b.call.playerState).toBe('idle');
	});

	it('shows the picture after going back, whoever comes on meanwhile', async () => {
		const tv = broadcast();
		const [a, b] = await inCalls('a', 'b');
		tv.attach(a.call);
		await tv.play(film, { ...options, start: 20_000 });
		await goesOn(a);
		tv.seek(1000);
		tv.attach(b.call);
		await wait(1500);
		await goesOn(a);
		await goesOn(b);
	});

	it('is not pushed out by a queue that goes on when its player is stopped', async () => {
		const tv = broadcast();
		const [a, b] = await inCalls('a', 'b');
		const refused: unknown[] = [];
		for (const { call } of [a, b]) {
			await call.play(film, options);
			call.player.once('sourceChange', () => {
				call.player.play(other, options).catch((error) => refused.push(error.code));
			});
		}
		tv.attach(a.call);
		b.call.leave();
		await wait(50);
		expect(refused).toEqual(['stopped', 'left']);
		expect(a.call.broadcast).toBe(tv);
		expect([a, b].map(({ call }) => call.player.state)).toEqual(['idle', 'idle']);
	});

	it('says what a live source can not do', async () => {
		const [a] = await inCalls('a');
		const input = [
			'-re',
			'-f',
			'lavfi',
			'-i',
			'testsrc2=size=320x180',
			'-f',
			'lavfi',
			'-i',
			'sine'
		];
		await a.call.play({ input }, { ...options, live: true });
		expect([a.call.isLive, a.call.canSeek, a.call.canPause]).toEqual([true, false, false]);
		expect(() => a.call.pause()).toThrow(code('not_pausable'));
		expect(() => a.call.seek(0)).toThrow(code('not_seekable'));
		await goesOn(a);
		a.call.leave();
		expect(() => broadcast().attach(a.call)).toThrow(code('left'));
		await expect(a.call.play(film, options)).rejects.toEqual(code('left'));
	});
});
