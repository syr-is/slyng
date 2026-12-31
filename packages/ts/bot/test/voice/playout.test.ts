import { describe, expect, it } from 'vitest';
import { Playout } from '../../src/voice/playout';

type Kind = 'video' | 'audio';
const frame = () => Buffer.alloc(1);

function setUp(live = false) {
	let clock = 5000;
	const sent: { kind: Kind; time: number; at: number; clock: number }[] = [];
	const playout = new Playout({
		start: 0,
		live,
		tracks: { video: 50, audio: 50 },
		bulky: 'video',
		now: () => clock,
		send: (kind, { time }, at) => sent.push({ kind: kind as Kind, time, at, clock })
	});
	const fill = (kinds: Kind[], from: number, to: number) => {
		for (let time = from; time < to; time += 50) {
			for (const kind of kinds) playout.push(kind, { data: frame(), time });
		}
	};
	const at = { video: 0, audio: 0 };
	/** The way the player does it: not more than there is room for. */
	const read = (to: number) => {
		for (const kind of ['video', 'audio'] as const) {
			for (; at[kind] < to && playout.hasRoom(kind); at[kind] += 50) {
				playout.push(kind, { data: frame(), time: at[kind] });
			}
		}
	};
	const run = (ms: number, meanwhile = () => {}) => {
		let last = playout.tick();
		for (const end = clock + ms; clock < end; ) {
			clock += 10;
			meanwhile();
			last = playout.tick();
		}
		return last;
	};
	const count = (kind: Kind) => sent.filter((s) => s.kind === kind).length;
	return { playout, sent, fill, read, run, count, sleep: (ms: number) => (clock += ms) };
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

	it('gets back near live after a stall, in one jump and with both tracks', () => {
		const { playout, read, run, sent } = setUp(true);
		read(4000);
		run(4100, () => read(4000));
		// Ten seconds of nothing, then all of it at once.
		expect(run(10_000)).toBe('waiting');
		let there = 16_000;
		run(4000, () => read((there += 10)));
		expect(there - playout.position).toBeLessThan(3000);
		for (const kind of BOTH) {
			const track = sent.filter((s) => s.kind === kind);
			const jumps = track.filter(({ time }, i) => i && time - track[i - 1].time > 50);
			expect(jumps).toHaveLength(1);
			const ats = track.map((s) => s.at);
			expect(ats).toEqual([...ats].sort((a, b) => a - b));
		}
		const [video, audio] = BOTH.map((kind) => sent.filter((s) => s.kind === kind).at(-1)!);
		expect(video.time).toBe(audio.time);
	});

	it("doesn't skip what the source doesn't have yet", () => {
		const { playout, read, run } = setUp(true);
		read(4000);
		run(4100, () => read(4000));
		run(10_000);
		// It goes on from where it was, and never has more than a second.
		let there = 5000;
		run(5000, () => read((there += 10)));
		expect(playout.position).toBeGreaterThan(7500);
		expect(playout.position).toBeLessThan(9600);
	});

	it('reads one track further when the other is late in the file', () => {
		const { playout, fill } = setUp();
		fill(['video'], 0, 1000);
		expect(playout.hasRoom('video')).toBe(true);
		fill(['audio'], 0, 400);
		expect(playout.hasRoom('video')).toBe(false);
		expect(playout.hasRoom('audio')).toBe(true);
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
