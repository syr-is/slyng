import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SlowMode } from './slow-mode';

const never = async () => null;

describe('SlowMode', () => {
	beforeEach(() => void vi.useFakeTimers());
	afterEach(() => void vi.useRealTimers());

	it('lets one of several simultaneous posts through', async () => {
		const slow = new SlowMode();
		const waits = await Promise.all([1, 2, 3].map(() => slow.claim('c', 'a', 30, never)));
		expect(waits).toEqual([0, 30, 30]);
	});

	it('counts down, then lets them post again', async () => {
		const slow = new SlowMode();
		await slow.claim('c', 'a', 30, never);
		vi.advanceTimersByTime(20_000);
		expect(await slow.claim('c', 'a', 30, never)).toBe(10);
		vi.advanceTimersByTime(10_000);
		expect(await slow.claim('c', 'a', 30, never)).toBe(0);
	});

	it('keeps people and channels apart', async () => {
		const slow = new SlowMode();
		await slow.claim('c', 'a', 30, never);
		expect(await slow.claim('c', 'b', 30, never)).toBe(0);
		expect(await slow.claim('d', 'a', 30, never)).toBe(0);
	});

	it('honours a post stored before a restart', async () => {
		const recent = new Date(Date.now() - 10_000);
		expect(await new SlowMode().claim('c', 'a', 30, async () => recent)).toBe(20);
	});
});
