import { afterEach, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';

afterEach(() => vi.unstubAllGlobals());

it('does not call private addresses for someone who signs in', async () => {
	const fetched = vi.fn(async () => Response.json({ name: 'syr' }));
	vi.stubGlobal('fetch', fetched);
	const config = { get: (name: string, or?: string) => (name === 'NODE_ENV' ? 'production' : or) };
	const service = new AuthService(
		{} as never,
		config as never,
		{} as never,
		{} as never,
		{} as never,
		{} as never,
		{} as never
	);
	for (const site of ['http://127.0.0.1:8000', 'http://surrealdb:8000', 'http://169.254.169.254']) {
		await expect(service.fetchInstanceManifest(site), site).rejects.toThrow('not an address');
	}
	expect(fetched).not.toHaveBeenCalled();
	expect(await service.fetchInstanceManifest('https://syr.example')).toEqual({ name: 'syr' });
});
