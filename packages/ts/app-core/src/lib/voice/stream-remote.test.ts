import type { StreamState } from '@slyng/call-keys';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StreamRemote } from './stream-remote.svelte';

let sent: unknown[][];
let remote: StreamRemote;
let seq: number;

const say = (state: StreamState['state'], position: number, duration: number | null = 60_000) =>
	remote.hear({
		type: 'slyng.stream-state/0.1',
		stream: 'x'.repeat(24),
		seq: ++seq,
		state,
		position,
		duration
	});
const pass = (ms: number) => {
	vi.advanceTimersByTime(ms);
	remote.tick();
};

beforeEach(() => {
	vi.useFakeTimers();
	sent = [];
	seq = 0;
	remote = new StreamRemote(['pause', 'seek', 'next'], (...all) => void sent.push(all));
	say('playing', 1000);
});
afterEach(() => void vi.useRealTimers());

it('goes on by itself while it plays, but not past the end', () => {
	pass(2000);
	expect(remote.position).toBe(3000);
	say('paused', 3000);
	pass(2000);
	expect(remote.position).toBe(3000);
	say('playing', 59_500);
	pass(2000);
	expect(remote.position).toBe(60_000);
});

it('asks once, and goes by what the streamer says', () => {
	remote.toggle();
	remote.toggle();
	expect(sent).toEqual([['pause']]);
	expect(remote.waiting).toBe('pause');
	expect(remote.state?.state).toBe('playing');
	say('paused', 1000);
	expect(remote.waiting).toBeNull();
	remote.toggle();
	expect(sent.at(-1)).toEqual(['resume']);
});

it('makes one jump of several steps', () => {
	remote.skip(30_000);
	pass(100);
	remote.skip(30_000);
	// What was said before the jump doesn't take it back.
	say('playing', 1100);
	expect(remote.position).toBe(60_000);
	pass(250);
	expect(sent).toEqual([['seek', 60_000]]);
	expect(remote.waiting).toBe('seek');
	say('buffering', 58_000);
	expect([remote.waiting, remote.position]).toEqual([null, 58_000]);
});

it('gives up waiting for someone who does nothing', () => {
	remote.seek(40_000);
	pass(250);
	expect(remote.position).toBe(40_000);
	pass(5001);
	expect(remote.waiting).toBeNull();
	expect(remote.position).toBeCloseTo(6251, -1);
});

it('ignores old messages, and jumps nowhere without a length', () => {
	const old = remote.state!;
	say('paused', 5000);
	remote.hear(old);
	expect(remote.state?.state).toBe('paused');
	say('playing', 5000, null);
	remote.skip(10_000);
	pass(300);
	expect(remote.length).toBeNull();
	expect(sent).toEqual([]);
});
