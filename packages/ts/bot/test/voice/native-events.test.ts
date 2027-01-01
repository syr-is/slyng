import { expect, it, vi } from 'vitest';
import { BroadcastInRust } from '../../src/voice/native';

const host = vi.hoisted(() => ({
	waits: [] as { key: number; name: string; values: string }[],
	isTold: false,
	wake: () => {},
	lastKey: 0,
	/** The way `host.rs` does it, which says that there is something only once. */
	put(key: number, name: string) {
		this.waits.push({ key, name, values: '[]' });
		if (this.isTold) return;
		this.isTold = true;
		setImmediate(this.wake);
	}
}));
vi.mock('../../src/native-module', () => ({
	loadNative: () => ({
		Host: class {
			constructor(wake: () => void) {
				host.wake = wake;
			}
			key = () => ++host.lastKey;
			waiting = () => host.waits.length;
			take() {
				host.isTold = host.waits.length > 0;
				return host.waits.shift() ?? null;
			}
			broadcast = () => ({ source: null, calls: [], pause: () => host.put(1, 'paused') });
		}
	})
}));
const turn = () => new Promise((done) => setImmediate(done));

it('leaves time for the rest when much comes at once', async () => {
	const tv = new BroadcastInRust();
	let count = 0;
	tv.on('playing', () => count++);
	tv.on('paused', () => (count += 10_000));
	for (let i = 0; i < 1000; i++) host.put(1, 'playing');
	await turn();
	expect(count).toBeGreaterThan(0);
	expect(count).toBeLessThan(1000);
	// But whoever asks for something has heard of all that came before.
	tv.pause();
	expect(count).toBe(11_000);
	host.put(1, 'playing');
	await vi.waitFor(() => expect(count).toBe(11_001));
});

it('refuses to go back by what is not a number', async () => {
	const tv = new BroadcastInRust();
	for (const rewind of [Infinity, NaN, -1]) {
		await expect(tv.play('x', { rewind })).rejects.toThrow('can only be a number from 0. Without');
	}
});
