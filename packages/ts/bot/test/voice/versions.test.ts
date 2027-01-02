import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readStreamState, STREAM_TOPICS, type StreamManifest } from '@slyng/call-keys';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Call, VideoOptions } from '../../src/voice/call';
import { isKeyframe } from '../../src/voice/frame-crypto';
import { Player } from '../../src/voice/player';

type Message = Record<string, unknown>;

/** Keeps what would have gone out. ffmpeg is the real one. */
class FakeCall extends EventEmitter {
	isConnected = true;
	viewers = new EventEmitter();
	told: { to: string | null; topic: string; message: Message }[] = [];
	pictures: (VideoOptions & { frames: Uint8Array[] })[] = [];
	sounds: { name?: string; packets: number }[] = [];
	tell = (to: string | null, topic: string, message: Message) =>
		void this.told.push({ to, topic, message });
	publishVideo = async (options: VideoOptions) => {
		const picture = { ...options, frames: [] as Uint8Array[] };
		this.pictures.push(picture);
		return { write: (data: Uint8Array) => void picture.frames.push(data), close: async () => {} };
	};
	publishAudio = async ({ name }: { name?: string }) => {
		const sound = { name, packets: 0 };
		this.sounds.push(sound);
		return { write: () => void sound.packets++, close: async () => {} };
	};
	texts = (to: string) =>
		this.told
			.filter((t) => t.to === to && t.topic === STREAM_TOPICS.text)
			.map((t) => t.message.text);
	get manifest() {
		return this.told.find((t) => t.topic === STREAM_TOPICS.manifest)!
			.message as unknown as StreamManifest;
	}
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const files = { allowFiles: true };
const VERSIONS = [
	{ codec: 'h264' as const, height: 480, bitrate: 900_000 },
	{ codec: 'vp9' as const, height: 240, bitrate: 300_000 },
	{ codec: 'vp8' as const, height: 240, fps: 15, bitrate: 300_000 }
];
let dir: string;
let film: string;
let call: FakeCall;
let player: Player;

beforeAll(() => {
	dir = mkdtempSync(join(tmpdir(), 'slyng-versions-'));
	film = join(dir, 'film.mkv');
	const cue = (n: number) => `${n + 1}\n00:00:0${n},000 --> 00:00:0${n + 1},000\n<i>${n}</i>\n`;
	writeFileSync(join(dir, 'inside.srt'), Array.from({ length: 8 }, (_, n) => cue(n)).join('\n'));
	writeFileSync(join(dir, 'next.vtt'), 'WEBVTT\n\n00:00.000 --> 00:08.000\nFrom a file\n');
	execFileSync('ffmpeg', [
		...['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=854x480:rate=30:duration=8'],
		...['-f', 'lavfi', '-i', 'sine=duration=8', '-i', join(dir, 'inside.srt')],
		...['0:v', '1:a', '1:a', '2:s'].flatMap((stream) => ['-map', stream]),
		...['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'],
		...['-c:a', 'libopus', '-c:s', 'srt', film]
	]);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
	call = new FakeCall();
	player = new Player(call as unknown as Call);
});
afterEach(() => player.stop());

describe('versions of a stream', { timeout: 20_000, retry: process.env.CI ? 2 : 0 }, () => {
	const audio = [
		{ index: 1, language: 'en' },
		{ index: 2, language: 'de', kind: 'commentary' as const }
	];
	const subtitles = [
		{ index: 3, language: 'en' },
		{ source: '', language: 'fr', label: 'Next to it' }
	];
	const play = () => {
		subtitles[1].source = join(dir, 'next.vtt');
		return player.play(film, { ...files, video: VERSIONS, audio, subtitles } as never);
	};

	it('offers all of them, each in its own format', async () => {
		await play();
		await wait(800);
		const { video, audio: sounds, subtitles: texts } = call.manifest;
		expect(video.map((v) => [v.mime.split(';')[0], v.width, v.height, v.fps])).toEqual([
			['video/H264', 854, 480, 30],
			['video/VP9', 426, 240, 30],
			['video/VP8', 426, 240, 15]
		]);
		expect(sounds.map((a) => [a.language, a.kind])).toEqual([
			['en', 'main'],
			['de', 'commentary']
		]);
		expect(texts.map((s) => [s.language, s.label])).toEqual([
			['en', ''],
			['fr', 'Next to it']
		]);
		expect(call.pictures.map((p) => p.name)).toEqual(video.map((v) => v.track));
		for (const { codec, frames } of call.pictures) {
			expect(isKeyframe(frames[0], codec!)).toBe(true);
			expect(frames.slice(1, 10).some((frame) => isKeyframe(frame, codec!))).toBe(false);
		}
		const [full, , half] = call.pictures.map((p) => p.frames.length);
		expect(Math.abs(half - full / 2)).toBeLessThan(4);
		expect(call.sounds.every((s) => s.packets > 20)).toBe(true);
	});

	it('says so only if it is live, and how far viewers may go back', async () => {
		await player.play(film, { ...files, audioOnly: true, rewind: 3 });
		expect(call.manifest).not.toHaveProperty('live');
		expect(call.manifest).not.toHaveProperty('rewind');
		await player.stop();
		call.told = [];
		await player.play(film, { ...files, audioOnly: true, live: true, rewind: 3 });
		expect(call.manifest).toMatchObject({ live: true, rewind: 3 });
		await player.stop();
		call.told = [];
		await player.play(film, { ...files, audioOnly: true, live: true });
		expect(call.manifest.live).toBe(true);
		expect(call.manifest.rewind).toBeUndefined();
		await expect(player.play(film, { ...files, rewind: -1 })).rejects.toThrow(RangeError);
	});

	it('stops encoding what nobody watches, and starts again with a keyframe', async () => {
		await play();
		await wait(400);
		const [first, second] = call.pictures;
		first.onWatched!(false);
		await wait(200);
		const [count, other] = [first.frames.length, second.frames.length];
		await wait(600);
		expect(first.frames).toHaveLength(count);
		expect(second.frames.length).toBeGreaterThan(other + 10);
		first.onWatched!(true);
		await wait(600);
		expect(first.frames.length).toBeGreaterThan(count + 5);
		expect(isKeyframe(first.frames[count], 'h264')).toBe(true);
	});

	it('sends subtitles to those who want them, in time and without marks', async () => {
		await play();
		const { stream } = call.manifest;
		const want = (who: string, id: string | null) =>
			call.viewers.emit('message', who, STREAM_TOPICS.want, {
				type: 'slyng.stream-want/0.1',
				stream,
				subtitles: id
			});
		want('maren', 's1');
		want('teo', 's2');
		const at = player.position;
		await wait(2200);
		// The answer comes at once, with what is on or nothing.
		expect(call.texts('maren').filter(Boolean)).toEqual(
			['0', '1', '2'].slice(Math.floor(at / 1000))
		);
		expect(call.texts('teo').filter(Boolean)).toEqual(['From a file']);
		player.seek(6100);
		await wait(700);
		expect(call.texts('maren').at(-1)).toBe('6');
		want('maren', null);
		const count = call.texts('maren').length;
		await wait(1200);
		expect(call.texts('maren')).toHaveLength(count);
	});

	it('sends the list again to whoever asks, and says when it is over', async () => {
		await play();
		call.viewers.emit('message', 'late', STREAM_TOPICS.ask, undefined);
		expect(call.told.at(-1)).toMatchObject({
			to: 'late',
			message: { stream: call.manifest.stream }
		});
		await player.stop();
		expect(call.told.at(-1)).toMatchObject({
			to: null,
			message: { type: 'slyng.stream-end/0.1', stream: call.manifest.stream }
		});
	});

	it('tells where it is, and what viewers press', async () => {
		await player.play(film, { ...files, height: 120, controls: ['next', 'seek', 'pause'] });
		const { stream, controls } = call.manifest;
		expect(controls).toEqual(['pause', 'seek', 'next']);
		const states = (to: string | null = null) =>
			call.told
				.filter((t) => t.to === to && t.topic === STREAM_TOPICS.state)
				.map((t) => readStreamState(t.message)!);
		expect(states().at(-1)).toMatchObject({ stream, state: 'playing' });
		expect(states().at(-1)!.duration).toBeGreaterThan(7000);
		player.pause();
		expect(states().at(-1)).toMatchObject({ state: 'paused' });
		player.seek(5000);
		expect(states().at(-1)).toMatchObject({ state: 'paused', position: 5000 });
		call.viewers.emit('message', 'late', STREAM_TOPICS.ask, null);
		expect(states('late')).toMatchObject([{ state: 'paused', position: 5000 }]);

		const heard: unknown[] = [];
		player.on('control', ({ call: _, ...press }) => heard.push(press));
		const press = (did: string, action: string, more = {}) =>
			call.viewers.emit('message', did, STREAM_TOPICS.control, {
				type: 'slyng.stream-control/0.1',
				stream,
				action,
				...more
			});
		press('maren', 'resume');
		press('maren', 'seek', { position: 3000 });
		press('maren', 'seek', { position: 1e12 });
		// Not offered, of another stream, and nothing that makes sense.
		press('maren', 'previous');
		press('maren', 'pause', { stream: 'x'.repeat(24) });
		press('maren', 'seek');
		for (let i = 0; i < 20; i++) press('teo', 'next');
		expect(heard).toEqual([
			{ did: 'maren', action: 'resume' },
			{ did: 'maren', action: 'seek', position: 3000 },
			{ did: 'maren', action: 'seek', position: player.duration },
			...Array.from({ length: 10 }, () => ({ did: 'teo', action: 'next' }))
		]);
		// It is up to the bot, so nothing has happened.
		expect(player.state).toBe('paused');
	});

	it('refuses what it can not offer', async () => {
		const code = (code: string) => expect.objectContaining({ code });
		const many = Array.from({ length: 100 }, () => VERSIONS[0]);
		await expect(player.play(film, { ...files, video: many })).rejects.toEqual(
			code('too_many_tracks')
		);
		const pictures = [{ index: 3, text: false }];
		await expect(player.play(film, { ...files, subtitles: pictures })).rejects.toEqual(
			code('subtitles_not_text')
		);
		// The same rules for subtitles as for the film.
		const inside = [{ source: 'http://127.0.0.1/a.srt' }];
		await expect(player.play(film, { ...files, subtitles: inside })).rejects.toEqual(
			code('source_refused')
		);
	});
});
