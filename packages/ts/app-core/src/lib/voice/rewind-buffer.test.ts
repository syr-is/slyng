import { beforeEach, describe, expect, it } from 'vitest';
import { RewindBuffer, type RewindEntry } from './rewind-buffer';

const T0 = 1_800_000_000_000;
const FRAME_MS = 100;
const KEY_MS = 2000;
const ENOUGH = { ms: 300_000, bytes: 1e9 };

let buffer: RewindBuffer;
beforeEach(() => (buffer = new RewindBuffer()));

/** Ten pictures a second and a keyframe every two seconds, between these milliseconds. */
function pictures(id: number, from: number, to: number, { size = 1000, base = 5000 } = {}) {
	for (let ms = from; ms < to; ms += FRAME_MS) {
		buffer.push(id, {
			rtp: (base + ms * 90) % 2 ** 32,
			key: (ms - from) % KEY_MS === 0,
			data: new ArrayBuffer(size),
			at: T0 + ms
		});
	}
}
function sound(id: number, from: number, to: number) {
	for (let ms = from; ms < to; ms += 20) {
		buffer.push(id, {
			rtp: ms * 48,
			key: true,
			data: new ArrayBuffer(100),
			at: T0 + ms
		});
	}
}
const since = (entry: RewindEntry | null) => (entry ? Math.round(entry.time - T0) : null);
/** The times of everything from here on, and the tracks it came from. */
function rest(entry: RewindEntry | null) {
	const times: number[] = [];
	const runs = new Set<number>();
	for (let at = entry; at; at = buffer.next(at)) {
		times.push(since(at)!);
		runs.add(at.run.id);
	}
	return { times, runs: [...runs] };
}

describe('what is kept', () => {
	it('begins with a keyframe', () => {
		buffer.start(1, 'picture', 'vp8');
		const data = new ArrayBuffer(10);
		buffer.push(1, { rtp: 0, key: false, data, at: T0 });
		expect(buffer.from).toBeNull();
		buffer.push(1, { rtp: 9000, key: true, data, at: T0 + 100 });
		buffer.push(1, { rtp: 18_000, key: false, data, at: T0 + 200 });
		expect(rest(buffer.find('picture', T0)).times).toEqual([100, 200]);
	});

	it('lets go of what is too old, up to a keyframe', () => {
		buffer.start(1, 'picture', 'vp8');
		buffer.start(2, 'sound', 'opus');
		sound(2, 0, 20_000);
		pictures(1, 0, 20_000);
		buffer.trim(T0 + 20_000, { ms: 11_000, bytes: 1e9 });
		// 9 seconds is in the group that began at 8.
		expect(since(buffer.find('picture', T0))).toBe(8000);
		expect(since(buffer.find('sound', T0))).toBe(8000);
		expect(buffer.from).toBe(T0 + 8000);
	});

	it('never takes more memory than it may', () => {
		buffer.start(1, 'picture', 'vp8');
		buffer.start(2, 'sound', 'opus');
		const bytes = 500_000;
		for (let ms = 0; ms < 120_000; ms += KEY_MS) {
			sound(2, ms, ms + KEY_MS);
			pictures(1, ms, ms + KEY_MS, { size: 5000 });
			buffer.trim(T0 + ms + KEY_MS, { ...ENOUGH, bytes });
			expect(buffer.bytes).toBeLessThanOrEqual(bytes);
		}
		const first = buffer.find('picture', T0)!;
		expect(first.item.key).toBe(true);
		expect(since(first)).toBeGreaterThan(100_000);
		expect(since(first)).toBeLessThan(118_000);
	});

	it('waits for a new keyframe if it has to let go of the only one', () => {
		buffer.start(1, 'picture', 'vp8');
		const push = (ms: number, key: boolean) =>
			buffer.push(1, {
				rtp: ms * 90,
				key,
				data: new ArrayBuffer(1000),
				at: T0 + ms
			});
		for (let i = 0; i < 50; i++) push(i * 100, i === 0);
		buffer.trim(T0 + 5000, { ...ENOUGH, bytes: 20_000 });
		expect(buffer.bytes).toBe(0);
		push(5000, false);
		expect(buffer.from).toBeNull();
		push(5100, true);
		expect(buffer.from).toBe(T0 + 5100);
	});

	it('holds sound alone to both limits too', () => {
		buffer.start(2, 'sound', 'opus');
		sound(2, 0, 60_000);
		buffer.trim(T0 + 60_000, { ms: 30_000, bytes: 1e9 });
		expect(buffer.from).toBe(T0 + 30_000);
		buffer.trim(T0 + 60_000, { ms: 30_000, bytes: 30_000 });
		expect(buffer.bytes).toBeLessThanOrEqual(30_000);
		expect(buffer.from).toBe(T0 + 58_000);
	});

	it('is nothing at all after clear', () => {
		buffer.start(1, 'picture', 'vp8');
		pictures(1, 0, 5000);
		buffer.addText(T0, 'Hello');
		buffer.clear();
		pictures(1, 5000, 9000);
		expect([buffer.bytes, buffer.from, buffer.textAt(T0 + 9000)]).toEqual([0, null, '']);
	});
});

describe('order and time', () => {
	it('puts in place what was sent again, and only once', () => {
		buffer.start(1, 'picture', 'vp8');
		const data = new ArrayBuffer(10);
		for (const i of [0, 1, 3, 4, 2, 2]) {
			buffer.push(1, { rtp: i * 9000, key: i === 0, data, at: T0 + i * 100 });
		}
		expect(rest(buffer.find('picture', T0)).times).toEqual([0, 100, 200, 300, 400]);
	});

	it('counts on when the clock starts over', () => {
		buffer.start(1, 'picture', 'vp8');
		pictures(1, 0, 4000, { base: 2 ** 32 - 90_000 });
		const { times } = rest(buffer.find('picture', T0));
		expect(times).toHaveLength(40);
		expect(times.at(-1)).toBe(3900);
		buffer.align(1, (2 ** 32 - 90_000 + 3900 * 90) % 2 ** 32, T0 + 4000);
		expect(since(buffer.find('picture', T0))).toBe(100);
	});

	it('goes by when things were played, and one odd answer changes nothing', () => {
		buffer.start(1, 'picture', 'vp8');
		pictures(1, 0, 4000);
		for (const late of [150, 151, 900, 149, 150]) buffer.align(1, 5000, T0 + late);
		expect(since(buffer.find('picture', T0))).toBe(150);
		// New ones don't move it by when they arrive.
		buffer.push(1, {
			rtp: 5000 + 4000 * 90,
			key: false,
			data: new ArrayBuffer(1),
			at: T0
		});
		expect(since(buffer.find('picture', T0))).toBe(150);
	});

	it('finds the keyframe before a picture, and the sound right there', () => {
		buffer.start(1, 'picture', 'vp8');
		buffer.start(2, 'sound', 'opus');
		sound(2, 0, 10_000);
		pictures(1, 0, 10_000);
		expect(since(buffer.find('picture', T0 + 5500))).toBe(4000);
		expect(since(buffer.find('sound', T0 + 5500))).toBe(5500);
		expect(buffer.find('sound', T0 + 20_000)).toBeNull();
	});

	it('goes on after what was let go of in the meantime', () => {
		buffer.start(1, 'picture', 'vp8');
		pictures(1, 0, 10_000);
		const old = buffer.find('picture', T0)!;
		buffer.trim(T0 + 10_000, { ms: 3000, bytes: 1e9 });
		expect(since(buffer.next(old))).toBe(6000);
	});
});

describe('another quality, format or language', () => {
	it('goes over to the next track at its first keyframe', () => {
		buffer.start(1, 'picture', 'h264');
		pictures(1, 0, 6000);
		// Both arrive for a while, as the old one is on until the new one can be.
		buffer.start(3, 'picture', 'vp9');
		pictures(3, 5000, 10_000, { base: 77 });
		const switched = rest(buffer.find('picture', T0));
		expect(switched.runs).toEqual([1, 3]);
		expect(switched.times).toEqual(Array.from({ length: 100 }, (_, i) => i * 100));
		const before = buffer.bytes;
		buffer.close(1);
		expect(buffer.bytes).toBeLessThan(before);
		expect(rest(buffer.find('picture', T0))).toEqual(switched);
		expect(buffer.find('picture', T0 + 4900)!.run.codec).toBe('h264');
		expect(buffer.find('picture', T0 + 5000)!.run.codec).toBe('vp9');
	});

	it('forgets one that was never shown', () => {
		buffer.start(1, 'picture', 'vp8');
		pictures(1, 0, 4000);
		buffer.start(3, 'picture', 'vp9');
		pictures(3, 3000, 4000);
		buffer.discard(3);
		pictures(1, 4000, 6000);
		const { runs, times } = rest(buffer.find('picture', T0));
		expect(runs).toEqual([1]);
		expect(times).toHaveLength(60);
	});

	it('plays what was chosen then', () => {
		buffer.start(2, 'sound', 'opus');
		sound(2, 0, 3000);
		buffer.close(2);
		buffer.start(4, 'sound', 'opus');
		sound(4, 3000, 6000);
		expect(buffer.find('sound', T0 + 1000)!.run.id).toBe(2);
		expect(buffer.find('sound', T0 + 4000)!.run.id).toBe(4);
	});
});

describe('gaps', () => {
	it('leads over them, within a track and between two', () => {
		buffer.start(1, 'picture', 'vp8');
		pictures(1, 0, 2000);
		pictures(1, 12_000, 14_000);
		buffer.close(1);
		buffer.start(3, 'picture', 'vp8');
		pictures(3, 30_000, 31_000);
		const { times } = rest(buffer.find('picture', T0));
		expect(times[20]).toBe(12_000);
		expect(times[40]).toBe(30_000);
		// Inside the gap, what was on the screen is what came before.
		expect(since(buffer.find('picture', T0 + 8000))).toBe(0);
	});
});

describe('subtitles', () => {
	it('says what was on then, also when it began before all we have', () => {
		buffer.start(1, 'picture', 'vp8');
		pictures(1, 0, 20_000);
		buffer.addText(T0 + 1000, 'One');
		buffer.addText(T0 + 9000, 'Two');
		buffer.addText(T0 + 12_000, '');
		buffer.trim(T0 + 20_000, { ms: 9000, bytes: 1e9 });
		expect(buffer.textAt(T0 + 10_500)).toBe('Two');
		expect(buffer.textAt(T0 + 13_000)).toBe('');
		expect(buffer.textAt(T0 + 2000)).toBe('');
	});

	it('keeps only so many, whoever sends them', () => {
		buffer.start(1, 'picture', 'vp8');
		pictures(1, 0, 20_000);
		for (let i = 0; i < 5000; i++) buffer.addText(T0 + i, `Number ${i}`);
		expect(buffer.textAt(T0 + 2999)).toBe('');
		expect(buffer.textAt(T0 + 4999)).toBe('Number 4999');
	});
});
