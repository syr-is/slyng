import { afterEach, expect, it, vi } from 'vitest';
import { fetchChecked, isPublicHost, publicOnly } from './public-host';

afterEach(() => vi.unstubAllGlobals());

it('sees through the ways to write a private address', () => {
	for (const url of [
		'http://127.0.0.1/',
		'http://2130706433/',
		'http://[::1]/',
		'http://[::ffff:127.0.0.1]/',
		'http://[fd00::1]/',
		'http://169.254.169.254/',
		'http://localhost/',
		'http://localhost./',
		'http://surrealdb:8000/',
		'http://minio./'
	]) {
		expect(isPublicHost(new URL(url).hostname, false), url).toBe(false);
	}
	expect(isPublicHost('slyng.example', false)).toBe(true);
	expect(isPublicHost('[2606:4700::1111]', false)).toBe(true);
});

it('does not follow a redirect to a private address', async () => {
	const fetched = vi.fn(
		async (_: URL) => new Response(null, { status: 302, headers: { location: 'http://10.0.0.1/' } })
	);
	vi.stubGlobal('fetch', fetched);
	await expect(
		fetchChecked(new URL('https://slyng.example/'), {}, publicOnly(false))
	).rejects.toThrow('10.0.0.1');
	expect(fetched).toHaveBeenCalledTimes(1);
});
