import { initCryptoWasm } from '@slyng/idp-crypto';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { IdpCryptoService } from './idp-crypto.service';

const service = (secret: string) => new IdpCryptoService({ get: () => secret } as never);
const SECRET = 'a secret that is only for this test';

beforeAll(() => initCryptoWasm());
afterEach(() => void vi.useRealTimers());

it('a key of the site stays open for a while, and is wiped after that', async () => {
	vi.useFakeTimers();
	const crypto = service(SECRET);
	const key = new Uint8Array(32).fill(7);
	const bundle = await crypto.encryptDelegateKey(key);
	let kept: Uint8Array | undefined;
	const read = () =>
		crypto.withDelegateKey(bundle, async (seed) => {
			kept = seed;
			return Array.from(seed);
		});
	// What one caller gets is wiped without touching the others.
	expect(await Promise.all([read(), read()])).toEqual([Array.from(key), Array.from(key)]);
	expect(kept).toEqual(new Uint8Array(32));
	expect(await read()).toEqual(Array.from(key));

	const { open } = crypto as unknown as { open: Map<string, Promise<Uint8Array>> };
	expect(open.size).toBe(1);
	const [inside] = await Promise.all(open.values());
	await vi.advanceTimersByTimeAsync(10 * 60_000);
	expect(open.size).toBe(0);
	expect(inside).toEqual(new Uint8Array(32));
	expect(await read()).toEqual(Array.from(key));
});

it('a key that does not open is not remembered', async () => {
	const bundle = await service(SECRET).encryptDelegateKey(new Uint8Array(32));
	const other = service('another secret, also only for this test');
	const open = () => other.withDelegateKey(bundle, async () => 'open');
	await expect(open()).rejects.toThrow();
	expect((other as unknown as { open: Map<string, unknown> }).open.size).toBe(0);
});
