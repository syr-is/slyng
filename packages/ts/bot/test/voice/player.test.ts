import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createReadStream, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAudioDecoder } from '../../src/voice/audio';
import type { Call, VideoOptions } from '../../src/voice/call';
import { isKeyframe } from '../../src/voice/frame-crypto';
import { Player } from '../../src/voice/player';

/** Notes what would have been sent. ffmpeg is the real one. */
class FakeCall extends EventEmitter {
	isConnected = true;
	sent = { video: [] as Sent[], audio: [] as Sent[] };
	open: string[] = [];
	viewers = new EventEmitter();
	told: { to: string | null; topic: string; message: Record<string, unknown> }[] = [];
	pictures: (VideoOptions & { frames: Sent[] })[] = [];
	tell = (to: string | null, topic: string, message: object) =>
		void this.told.push({ to, topic, message: message as Record<string, unknown> });
	private output(kind: 'video' | 'audio', frames?: Sent[]) {
		this.open.push(kind);
		return Promise.resolve({
			write: (data: Uint8Array, at: number) => {
				const sent = { data, at, clock: performance.now() };
				this.sent[kind].push(sent);
				frames?.push(sent);
			},
			close: async () => void this.open.splice(this.open.indexOf(kind), 1)
		});
	}
	publishVideo = (options: VideoOptions) => {
		const picture = { ...options, frames: [] as Sent[] };
		this.pictures.push(picture);
		return this.output('video', picture.frames);
	};
	publishAudio = () => this.output('audio');
}
interface Sent {
	data: Uint8Array;
	at: number;
	clock: number;
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
let dir: string;
let call: FakeCall;
let player: Player;
let server: Server | undefined;
const ffmpeg = (...args: string[]) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args]);
const files = { allowFiles: true };
const film = () => join(dir, 'film.mp4');

beforeAll(() => {
	dir = mkdtempSync(join(tmpdir(), 'slyng-player-'));
	const picture = ['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25:duration=8'];
	const sound = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=8'];
	const codecs = ['-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25', '-pix_fmt', 'yuv420p'];
	ffmpeg(...picture, ...sound, ...codecs, '-c:a', 'aac', film());
	ffmpeg(...sound, '-t', '1', join(dir, 'sound.wav'));
	ffmpeg(...picture, ...codecs, '-t', '1', join(dir, 'silent.mp4'));
	ffmpeg('-i', film(), '-c', 'copy', join(dir, 'film.ts'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
	call = new FakeCall();
	player = new Player(call as unknown as Call);
});
afterEach(async () => {
	await player.stop();
	server?.closeAllConnections();
	server?.close();
	server = undefined;
});

/** How loud the last packets were. */
async function loudness(packets: Sent[]) {
	const decoder = createAudioDecoder();
	const peaks = packets.map(({ data }) => Math.max(...decoder.decode(data)[0]));
	decoder.close();
	return Math.max(...peaks.slice(-3));
}

// These go by the clock, and the machines GitHub lends out sometimes stall.
const retry = process.env.CI ? 2 : 0;

describe('Player', { timeout: 20_000, retry }, () => {
	it('plays a file in real time, and tells where it is', async () => {
		await player.play(film(), files);
		expect(player.state).toBe('playing');
		expect(player.isLive).toBe(false);
		await wait(1500);
		expect(player.duration).toBeGreaterThan(7900);
		expect(player.position).toBeGreaterThan(1300);
		expect(player.position).toBeLessThan(1700);
		// 30 pictures and 50 packets of sound a second.
		expect(call.sent.video.length / 45).toBeCloseTo(1, 0);
		expect(call.sent.audio.length / 75).toBeCloseTo(1, 0);
		const late = [...call.sent.video, ...call.sent.audio].map((s) => s.clock - s.at);
		// One may be held up by something else on this computer, but not most of them.
		late.sort((a, b) => a - b);
		expect(late[Math.floor(late.length * 0.95)]).toBeLessThan(60);
		// 4 by 3, with bars to 16 by 9 and not blown up.
		const [first] = call.sent.video;
		const size = [first.data[6] + (first.data[7] << 8), first.data[8] + (first.data[9] << 8)];
		expect(size).toEqual([428, 240]);
	});

	it('keeps the picture there while it is paused, also after a jump', async () => {
		await player.play(film(), { ...files, width: 320, height: 240 });
		await wait(500);
		player.pause();
		const before = call.sent.video.length;
		const stills = () => call.sent.video.slice(before);
		// Someone may come at any time, so there is always another keyframe.
		await vi.waitFor(() => expect(stills().length).toBeGreaterThan(2), 4000);
		const isKey = ({ data }: Sent) => isKeyframe(Buffer.from(data), 'vp8');
		expect(isKey(stills()[0])).toBe(true);
		expect(stills().filter(isKey).length).toBeGreaterThan(1);
		const clock = stills()[0].clock;
		expect(stills().filter((s) => s.clock < clock + 900)).toHaveLength(1);

		const jumped = call.sent.video.length;
		player.seek(6000);
		await vi.waitFor(() => expect(call.sent.video.length).toBeGreaterThan(jumped), 2000);
		expect(player.state).toBe('paused');
		expect(isKey(call.sent.video[jumped])).toBe(true);

		const resumed = call.sent.video.length;
		player.resume();
		await wait(700);
		const moving = call.sent.video.slice(resumed);
		expect(moving.length).toBeGreaterThan(8);
		// One more of the old one may come before it.
		expect(moving.slice(0, 2).some(isKey)).toBe(true);
		const times = call.sent.video.map(({ at }) => at);
		expect(times.every((at, i) => i === 0 || at > times[i - 1])).toBe(true);
	});

	it('pauses, resumes, seeks and ends', async () => {
		const events: string[] = [];
		for (const name of ['playing', 'paused', 'buffering', 'ended'] as const) {
			player.on(name, () => events.push(name));
		}
		await player.play(film(), files);
		await wait(300);
		player.pause();
		const at = player.position;
		const count = call.sent.audio.length;
		await wait(700);
		expect(player.position).toBe(at);
		expect(call.sent.audio).toHaveLength(count);
		player.resume();
		await wait(300);
		expect(player.position).toBeGreaterThan(at + 200);
		expect(player.position).toBeLessThan(at + 400);
		player.seek(7000);
		await new Promise((done) => player.once('ended', () => done(null)));
		expect(events).toEqual(
			'buffering playing paused buffering playing buffering playing ended'.split(' ')
		);
		expect(player.state).toBe('idle');
		await wait(50);
		expect(call.open).toEqual([]);
		for (const track of [call.sent.video, call.sent.audio]) {
			const ats = track.map((s) => s.at);
			expect(ats).toEqual([...ats].sort((a, b) => a - b));
		}
	});

	it('changes the volume right away', async () => {
		await player.play({ input: ['-f', 'lavfi', '-i', 'sine=frequency=440'] });
		await wait(500);
		const normal = await loudness(call.sent.audio);
		player.setVolume(0.25);
		await wait(200);
		expect((await loudness(call.sent.audio.slice(-8))) / normal).toBeCloseTo(0.25, 1);
		expect(() => player.setVolume(3)).toThrow(RangeError);
	});

	it('plays what has only sound or only a picture', async () => {
		await player.play(join(dir, 'sound.wav'), files);
		expect(call.open).toEqual(['audio']);
		await player.play(join(dir, 'silent.mp4'), files);
		expect(call.open).toEqual(['video']);
		const inputs = ['-f', 'lavfi', '-i', 'testsrc2', '-f', 'lavfi', '-i', 'sine'];
		await player.play({ input: inputs });
		expect([...call.open].sort()).toEqual(['audio', 'video']);
		await player.play(film(), { ...files, audioOnly: true });
		expect(call.open).toEqual(['audio']);
	});

	it('plays a stream from Node, which has no other place to go', async () => {
		await player.play(createReadStream(join(dir, 'film.ts')));
		await wait(200);
		expect(call.sent.video.length).toBeGreaterThan(3);
		expect(() => player.seek(0)).toThrow(expect.objectContaining({ code: 'not_seekable' }));
	});

	// Both with little sound left, where ffmpeg gets to the end of the picture,
	// and with more than we ever read ahead.
	it('says when it would start where no picture is left', async () => {
		const long = join(dir, 'long.mp4');
		execFileSync('ffmpeg', [
			...['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25:duration=2'],
			...['-f', 'lavfi', '-i', 'sine=duration=60', '-c:v', 'libx264', '-preset', 'ultrafast'],
			...['-pix_fmt', 'yuv420p', '-c:a', 'aac', long]
		]);
		for (const start of [5000, 58_000]) {
			const playing = player.play(long, { ...files, start });
			await expect(playing).rejects.toThrow('no picture from here on');
			await expect(playing).rejects.toEqual(expect.objectContaining({ code: 'source_failed' }));
			expect(player.state).toBe('idle');
			await player.play(long, { ...files, start, audioOnly: true });
			expect(player.position).toBeGreaterThanOrEqual(start);
		}
	});

	it('says what is wrong', async () => {
		const code = (code: string) => expect.objectContaining({ code });
		await expect(player.play(film())).rejects.toEqual(code('source_refused'));
		await expect(player.play('http://127.0.0.1/')).rejects.toEqual(code('source_refused'));
		await expect(player.play(join(dir, 'none.mp4'), files)).rejects.toEqual(code('source_failed'));
		const missing = player.play(film(), { ...files, ffmpeg: 'no-such-ffmpeg' });
		await expect(missing).rejects.toEqual(code('ffmpeg_missing'));
		await expect(missing).rejects.toThrow('Install it');
		const starting = player.play(film(), files);
		const stopped = expect(starting).rejects.toEqual(code('stopped'));
		await player.stop();
		await stopped;
		expect(player.state).toBe('idle');
	});

	it('waits with a file while the call is away', async () => {
		await player.play(film(), files);
		await wait(200);
		call.emit('reconnecting', 'test');
		const at = player.position;
		expect(player.state).toBe('buffering');
		await wait(500);
		expect(player.position).toBe(at);
		call.emit('reconnected');
		expect(player.state).toBe('playing');
		call.emit('closed', 'test');
		expect(player.state).toBe('idle');
	});

	it('leaves the outputs alone when something replaced fails late', async () => {
		const inside = player as unknown as { prepare(...args: unknown[]): Promise<void> };
		const prepare = inside.prepare.bind(player);
		let refuse!: (error: Error) => void;
		inside.prepare = () => new Promise((_, reject) => (refuse = reject));
		const first = player.play('http://slow.example/live').catch((error: Error) => error);
		inside.prepare = prepare;
		await player.play(film(), files);
		refuse(new Error('no such host'));
		expect(await first).toMatchObject({ code: 'stopped' });
		await wait(200);
		expect(player.state).toBe('playing');
		expect([...call.open].sort()).toEqual(['audio', 'video']);
	});

	it('opens a source once when resumed while waiting to try again', async () => {
		const bytes = readFileSync(join(dir, 'film.ts'));
		server = createServer((_, to) => {
			to.writeHead(200, { 'content-type': 'video/mp2t' });
			to.write(bytes);
		});
		await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
		const { port } = server.address() as AddressInfo;
		await player.play(`http://127.0.0.1:${port}/live`, { allowLocal: true, live: true });
		const inside = player as unknown as {
			session: { decoded?: { kill(): void } };
			launch(...args: unknown[]): void;
		};
		const launch = inside.launch.bind(player);
		let launched = 0;
		inside.launch = (...args) => {
			launched++;
			launch(...args);
		};
		inside.session.decoded!.kill();
		await new Promise((done) => player.once('buffering', () => done(null)));
		player.pause();
		player.resume();
		await wait(2500);
		expect(launched).toBe(1);
	});

	it('comes back to a live stream that breaks off, without passwords in errors', async () => {
		let requests = 0;
		const bytes = readFileSync(join(dir, 'film.ts'));
		let gone = false;
		server = createServer(async (_, to) => {
			requests++;
			if (gone) return void to.writeHead(404).end();
			to.writeHead(200, { 'content-type': 'video/mp2t' });
			// About three seconds of it, and that was that.
			to.write(bytes.subarray(0, Math.round((bytes.length * 3) / 8)));
			await wait(300);
			to.end();
		});
		await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
		const { port } = server.address() as AddressInfo;
		const url = `http://me:hunter2@127.0.0.1:${port}/live`;
		await player.play(url, { allowLocal: true });
		expect(player.isLive).toBe(true);
		// ffmpeg connects again by itself, so it has to go for us to notice.
		(player as unknown as { session: { decoded: { kill(): void } } }).session.decoded.kill();
		const asked = requests;
		await new Promise((done) => player.once('buffering', () => done(null)));
		await new Promise((done) => player.once('playing', () => done(null)));
		expect(requests).toBeGreaterThan(asked);
		await player.stop();
		gone = true;
		const error = await player.play(url, { allowLocal: true }).catch((e: Error) => e);
		expect(String(error)).toContain('404');
		expect(String(error)).not.toContain('hunter2');
	});
});
