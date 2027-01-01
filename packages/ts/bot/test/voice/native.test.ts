import { execFileSync } from 'node:child_process';
import { createReadStream, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Client, SlyngError } from '../../src';
import { loadNative } from '../../src/native-module';
import { Call } from '../../src/voice/call';
import { BroadcastInRust, CallInRust } from '../../src/voice/native';
import { Broadcast, Playback, type PlaySource } from '../../src/voice/player';

const isThere = (() => {
	try {
		return !!loadNative();
	} catch (error) {
		// Where it was built, skipping its tests would hide that it is broken.
		if (process.env.SLYNG_NATIVE) throw error;
		return false;
	}
})();
const code = (code: string) => expect.objectContaining({ code });
const url = 'https://slyng.example';

describe('calls in Rust', () => {
	it('says so if they can not be loaded, and never does without', () => {
		if (isThere) return void new Client({ url, media: 'native' });
		expect(() => new Client({ url, media: 'native' })).toThrow(SlyngError);
		expect(() => new Client({ url, media: 'native' })).toThrow(code('native_unavailable'));
	});

	it('have everything that those in TypeScript have', () => {
		const names = (of: object) => Object.getOwnPropertyNames(of);
		// Those that only the TypeScript version itself uses.
		const inside = [
			...['constructor', 'connect', 'reconnect', 'end', 'tell', 'hear', 'followRights'],
			...['publish', 'output', 'missed', 'receive', 'show', 'release', '_pauseIn', '_isPausedIn'],
			...['activeFeeds', 'prepare', 'launch', 'readSubtitles', 'read', 'share', 'begin', 'offer'],
			...['isFed', 'keep', 'tellViewers', 'encodeWatched', 'sendPicture', 'write', 'stopEncoders'],
			...['sendSound', 'encode', 'scale', 'tick', 'finished', 'watch', 'later', 'kill', 'fail'],
			...['drop', 'unshare', 'set', 'isPaused', 'keepStill', 'needsStill', 'writePicture'],
			...['press', 'left', 'stateIn', 'sendState', 'controls']
		];
		// These only put others of them together.
		const both = ['broadcast', 'play', 'position', 'isLive', 'stop'];
		const missing = (base: object, own: object) =>
			names(base).filter((name) => !inside.includes(name) && !names(own).includes(name));
		const calls = missing(Call.prototype, CallInRust.prototype);
		expect(calls.filter((name) => !both.includes(name))).toEqual([]);
		expect(missing(Playback.prototype, BroadcastInRust.prototype)).toEqual([]);
		expect(missing(Broadcast.prototype, BroadcastInRust.prototype)).toEqual([]);
	});
});

describe.skipIf(!isThere)('a broadcast in Rust', { timeout: 20_000 }, () => {
	let dir: string;
	let film: string;
	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), 'slyng-native-'));
		film = join(dir, 'film.ts');
		execFileSync('ffmpeg', [
			...['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:duration=10'],
			...['-f', 'lavfi', '-i', 'sine=duration=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', film]
		]);
	});
	afterAll(() => rmSync(dir, { recursive: true, force: true }));

	it('refuses buttons that do not exist, as the other one does', async () => {
		const tv = await new Client({ url, media: 'native' }).createBroadcast();
		const controls = ['dance'] as never;
		await expect(tv.play(film, { allowFiles: true, controls })).rejects.toThrow(RangeError);
	});

	it('tells what happens the way the other one does', async () => {
		const client = new Client({ url, media: 'native' });
		const tv = await client.createBroadcast();
		expect(tv).toBeInstanceOf(Broadcast);
		const said: unknown[] = [];
		for (const name of ['buffering', 'playing', 'paused', 'ended'] as const) {
			tv.on(name, () => said.push(name));
		}
		tv.on('seeked', (to) => said.push(to));
		tv.on('sourceChange', (source: PlaySource | null) => said.push(source));
		const source = { input: ['-f', 'lavfi', '-i', 'sine=duration=1'] };
		await tv.play(source, { audioOnly: true });
		expect([tv.state, tv.source]).toEqual(['playing', source]);
		await new Promise<void>((done) => tv.once('ended', done));
		await tv.play(film, { allowFiles: true, controls: ['pause', 'seek'] });
		expect([tv.canSeek, tv.canPause, tv.isLive, tv.calls]).toEqual([true, true, false, []]);
		expect(tv.duration).toBeGreaterThan(9_900);
		// Listeners have heard of it when these return.
		tv.pause();
		tv.seek(5000);
		tv.resume();
		await vi.waitFor(() => expect(tv.state).toBe('playing'), 5000);
		expect(tv.position).toBeGreaterThanOrEqual(5000);
		await tv.stop();
		expect(said).toEqual([
			...['buffering', source, 'playing', null, 'ended', 'buffering', film, 'playing'],
			...['paused', 5000, 'buffering', 'playing', null]
		]);
	});

	it('fails with the same errors', async () => {
		const tv = new BroadcastInRust();
		await expect(tv.play(film)).rejects.toEqual(code('source_refused'));
		await expect(tv.play(film, { rewind: -1 })).rejects.toThrow(RangeError);
		expect(() => tv.setVolume(3)).toThrow(RangeError);
		expect(() => tv.seek(0)).toThrow(code('not_seekable'));
		await tv.play(createReadStream(film));
		expect(() => tv.seek(0)).toThrow(code('not_seekable'));
		const stopped = expect(tv.play(film, { allowFiles: true })).rejects.toEqual(code('stopped'));
		await tv.stop();
		await stopped;
	});

	it('does not take calls of the other kind', () => {
		const call = { isClosed: false, _isNative: true } as unknown as Call;
		expect(() => new BroadcastInRust().attach({} as Call)).toThrow(code('other_media'));
		expect(() => new Broadcast().attach(call)).toThrow(code('other_media'));
	});

	it('passes on what goes wrong when joining', async () => {
		const error = new SlyngError('forbidden', 'Not here');
		const joining = CallInRust.join({
			channelId: 'channel:1',
			getAccess: () => Promise.reject(error)
		});
		await expect(joining).rejects.toBe(error);
	});
});
