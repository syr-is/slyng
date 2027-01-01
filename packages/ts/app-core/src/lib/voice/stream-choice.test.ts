import { describe, expect, it } from 'vitest';
import type { StreamPicture } from '@slyng/call-keys';
import { canPlay, choosePicture, ConnectionLimit, qualities } from './stream-choice';

const H264 = 'video/H264;level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f';
const VP9 = 'video/VP9;profile-id=0';
const picture = (track: string, mime: string, height: number, mbit: number): StreamPicture => ({
	track,
	mime,
	height,
	width: (height * 16) / 9,
	fps: 30,
	bitrate: mbit * 1e6
});
const big = picture('big', H264, 1080, 5);
const middle = picture('middle', VP9, 720, 1.8);
const small = picture('small', 'video/VP8', 360, 0.6);
const video = [big, middle, small];

const auto = { quality: null, format: null };
const fine = { unplayable: new Set<string>(), rough: new Set<string>(), width: 1900, limit: Infinity };
const pick = (choice = {}, circumstances = {}) =>
	choosePicture(video, { ...auto, ...choice }, { ...fine, ...circumstances })?.track;

describe('choosePicture', () => {
	it('takes the smallest that fills its place, or the biggest there is', () => {
		expect(pick()).toBe('big');
		expect(pick({}, { width: 1300 })).toBe('middle');
		expect(pick({}, { width: 300 })).toBe('small');
		expect(pick({}, { width: 4000 })).toBe('big');
	});

	it('goes by the connection, but always shows something', () => {
		expect(pick({}, { limit: 2e6 })).toBe('middle');
		expect(pick({}, { limit: 1 })).toBe('small');
	});

	it('leaves out what does not play, and what plays badly if it can', () => {
		expect(pick({}, { unplayable: new Set(['big']) })).toBe('middle');
		expect(pick({}, { rough: new Set(['big', 'middle']) })).toBe('small');
		expect(pick({}, { rough: new Set(['big', 'middle', 'small']) })).toBe('big');
		expect(pick({}, { unplayable: new Set(['big', 'middle', 'small']) })).toBeUndefined();
	});

	it('does what the viewer says, unless that is not there', () => {
		expect(pick({ quality: '360p, 30 fps' })).toBe('small');
		expect(pick({ format: 'VP9' }, { width: 100 })).toBe('middle');
		expect(pick({ format: 'VP9' }, { unplayable: new Set(['middle']) })).toBe('big');
	});

	it('lists the sizes, best first', () => {
		const more = [small, middle, { ...middle, track: 'x', fps: 60 }, big, { ...big, track: 'y' }];
		expect(qualities(more)).toEqual([
			'1080p, 30 fps',
			'720p, 60 fps',
			'720p, 30 fps',
			'360p, 30 fps'
		]);
	});
});

describe('canPlay', () => {
	const codecs = [
		{ mimeType: 'video/VP8' },
		{ mimeType: 'video/VP9', sdpFmtpLine: 'profile-id=2' },
		{ mimeType: 'video/H264', sdpFmtpLine: 'packetization-mode=1;profile-level-id=42e034' }
	];
	it('compares the format and its profile, not the level', () => {
		expect(canPlay(small, codecs)).toBe(true);
		expect(canPlay(big, codecs)).toBe(true);
		expect(canPlay(middle, codecs)).toBe(false);
		expect(canPlay({ mime: H264.replace('42e0', '6400') }, codecs)).toBe(false);
		expect(canPlay({ mime: 'video/H265' }, codecs)).toBe(false);
	});
});

describe('ConnectionLimit', () => {
	it('goes down after two bad seconds, and up again after calm ones', () => {
		const limit = new ConnectionLimit();
		let now = 0;
		const seconds = (count: number, trouble: boolean, current: number) => {
			for (let i = 0; i < count; i++) limit.report(trouble, current, video, (now += 1000));
		};
		seconds(1, true, big.bitrate);
		seconds(1, false, big.bitrate);
		seconds(1, true, big.bitrate);
		expect(limit.value).toBe(Infinity);
		seconds(1, true, big.bitrate);
		expect(limit.value).toBe(middle.bitrate);
		seconds(9, false, middle.bitrate);
		expect(limit.value).toBe(middle.bitrate);
		seconds(1, false, middle.bitrate);
		expect(limit.value).toBe(big.bitrate);
		// Bad again, so this time it waits twice as long.
		seconds(2, true, big.bitrate);
		seconds(19, false, middle.bitrate);
		expect(limit.value).toBe(middle.bitrate);
		seconds(1, false, middle.bitrate);
		expect(limit.value).toBe(big.bitrate);
	});

	it('has nowhere to go below the smallest', () => {
		const limit = new ConnectionLimit();
		for (let i = 0; i < 9; i++) limit.report(true, small.bitrate, video, i * 1000);
		expect(limit.value).toBe(Infinity);
	});
});
