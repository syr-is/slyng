import { describe, expect, it } from 'vitest';
import type { Kind } from '../../src/voice/frame-crypto';
import { Playout } from '../../src/voice/playout';

/** A keyframe every second, told by the lowest bit. */
const frame = (time: number) => Buffer.from([time % 1000 ? 1 : 0]);

function setUp(live = false) {
	let clock = 5000;
	const sent: { kind: Kind; at: number; clock: number }[] = [];
	const playout = new Playout({
		start: 0,
		live,
		tracks: { video: 50, audio: 50 },
		now: () => clock,
		send: (kind, _, at) => sent.push({ kind, at, clock })
	});
	const fill = (kinds: Kind[], from: number, to: number) => {
		for (let time = from; time < to; time += 50) {
			for (const kind of kinds) playout.push(kind, { data: frame(time), time });
		}
	};
	const run = (ms: number) => {
		let last = playout.tick();
		for (const end = clock + ms; clock < end; ) {
			clock += 10;
			last = playout.tick();
		}
		return last;
	};
	const count = (kind: Kind) => sent.filter((s) => s.kind === kind).length;
	return { playout, sent, fill, run, count, sleep: (ms: number) => (clock += ms) };
}
const BOTH: Kind[] = ['video', 'audio'];

describe('Playout', () => {
	it('waits for both tracks, then sends each frame when it is due', () => {
		const { playout, fill, run, sent } = setUp();
		fill(['video'], 0, 1000);
		expect(run(100)).toBe('waiting');
		fill(['audio'], 0, 1000);
		run(500);
		expect(playout.position).toBe(500);
		expect(sent).toHaveLength(22);
		for (const { at, clock } of sent) expect(Math.abs(at - clock)).toBeLessThanOrEqual(10);
	});

	it('stands still while paused, and goes on in step with the clock', () => {
		const { playout, fill, run, sent } = setUp();
		fill(BOTH, 0, 3000);
		run(500);
		playout.hold('paused');
		expect(run(60_000)).toBe('waiting');
		expect(playout.position).toBe(500);
		playout.release('paused');
		run(100);
		expect(playout.position).toBe(600);
		const { at, clock } = sent.at(-1)!;
		expect(Math.abs(at - clock)).toBeLessThanOrEqual(10);
	});

	it('stops both when one runs dry, and picks up where that was', () => {
		const { playout, fill, run, count } = setUp();
		fill(['video'], 0, 1000);
		fill(['audio'], 0, 3000);
		expect(run(2000)).toBe('waiting');
		expect(playout.position).toBe(1000);
		expect(count('audio') - count('video')).toBeLessThanOrEqual(1);
		fill(['video'], 1000, 3000);
		run(500);
		expect(playout.position).toBe(1500);
		expect(count('audio')).toBe(count('video'));
	});

	it('goes on without a track that has a gap or is over', () => {
		const { fill, run, playout } = setUp();
		fill(['video'], 0, 1000);
		fill(['audio'], 0, 5000);
		expect(run(2000)).not.toBe('waiting');
		playout.finish('video');
		playout.finish('audio');
		expect(run(4000)).toBe('ended');
	});

	it('goes on from where it was after the computer slept', () => {
		const { playout, fill, run, sleep } = setUp();
		fill(BOTH, 0, 3000);
		run(500);
		sleep(60_000);
		run(100);
		expect(playout.position).toBeLessThan(700);
	});

	it('gets back near live after a stall, on a keyframe', () => {
		const { playout, fill, run, sent } = setUp(true);
		fill(BOTH, 0, 4000);
		run(4100);
		// Ten seconds of nothing, then all of it at once.
		expect(run(10_000)).toBe('waiting');
		fill(BOTH, 4000, 16_000);
		run(100);
		expect(playout.position).toBeGreaterThan(13_000);
		expect(playout.position % 1000).toBeLessThan(200);
		const ats = sent.map((s) => s.at);
		expect(ats).toEqual([...ats].sort((a, b) => a - b));
	});

	it("doesn't skip anything of a recording", () => {
		const { playout, fill, run } = setUp();
		fill(BOTH, 0, 1000);
		run(11_000);
		fill(BOTH, 1000, 12_000);
		run(100);
		expect(playout.position).toBeLessThan(1200);
	});
});
