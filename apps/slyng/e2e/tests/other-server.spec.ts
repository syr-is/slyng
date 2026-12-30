import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import { API_URL, OTHER_API_URL, OTHER_WEB_URL, WEB_URL } from '../lib/env';
import { request, signUp, type Person } from '../lib/people';

/** Sign in at `api` through the server at `home`, which answers however it likes. */
async function signInThrough(
	home: string,
	approve: (consent: URL) => Promise<{ code: string; delegation_id: string }>
) {
	const { body } = await request('POST', '/auth/login', { instance_url: home });
	const consent = new URL(body.consent_url);
	const { code, delegation_id } = await approve(consent);
	const query = new URLSearchParams({
		code,
		delegation_id,
		state: consent.searchParams.get('state')!
	});
	const reply = await fetch(`${API_URL}/api/auth/callback?${query}`, { redirect: 'manual' });
	return new URL(reply.headers.get('location')!, WEB_URL);
}

/** A server that says whoever signs in is `did`. */
async function hostile(token: (origin: string) => object) {
	const server = createServer((req, res) => {
		const origin = `http://localhost:${(server.address() as AddressInfo).port}`;
		res.setHeader('Content-Type', 'application/json');
		const platform = Object.fromEntries(
			['consent', 'token', 'sign', 'challenge', 'delegations', 'revoke'].map((k) => [
				k,
				`${origin}/${k}`
			])
		);
		if (req.url === '/token') res.end(JSON.stringify(token(origin)));
		else if (req.url === '/challenge') res.end(JSON.stringify({ signature: 'z1111' }));
		else res.end(JSON.stringify({ platform }));
	});
	await new Promise<void>((done) => server.listen(0, done));
	const origin = `http://localhost:${(server.address() as AddressInfo).port}`;
	return { origin, close: () => server.close() };
}

const forged = (victim: Person, extra = {}) => ({
	access_token: 'x',
	token_type: 'Bearer',
	expires_in: 3600,
	did: victim.did,
	delegate_public_key: 'z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK',
	scopes: [],
	...extra
});
const approve = async () => ({ code: 'x', delegation_id: 'x' });

test("a server can't sign its people in as somebody else", async () => {
	const victim = await signUp('Maren');
	for (const extra of [
		{},
		{ proof: { statement: '{}', signature: 'z1111', rotations: [] } },
		{
			proof: {
				statement: JSON.stringify({
					createdAt: new Date().toISOString(),
					delegate: 'z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK',
					did: victim.did,
					platform_name: 'Slyng',
					platform_origin: WEB_URL,
					scope: 'platform'
				}),
				signature: `z${'1'.repeat(64)}`,
				rotations: []
			}
		}
	]) {
		const evil = await hostile(() => forged(victim, extra));
		const landed = await signInThrough(evil.origin, approve);
		evil.close();
		expect(landed.searchParams.get('slyng_bridge')).toBeNull();
		expect(landed.searchParams.get('error')).toMatch(/prove/);
	}
	// And the account still belongs to this server.
	const { body } = await victim.call('GET', '/auth/me');
	expect(JSON.stringify(body)).toContain(WEB_URL);
});

test('an account on another server signs in here, with proof', async ({ browser }) => {
	const teo = await signUp('Teo', OTHER_API_URL);
	const context = await browser.newContext();
	await context.addInitScript(
		([home, token]) => {
			if (location.origin === home) localStorage.setItem('slyng_session', token);
		},
		[OTHER_WEB_URL, teo.token]
	);
	const page = await context.newPage();
	await page.goto(`${WEB_URL}/login`);
	await page.getByRole('button', { name: 'Sign in via Syr' }).click();
	await page.getByPlaceholder('syr.example.com').fill(OTHER_WEB_URL);
	await page.getByRole('button', { name: 'Continue' }).click();
	await page.waitForURL(/platform-consent/);
	await page.locator('input[type=password]').fill(teo.password);
	await page.getByRole('button', { name: 'Authorize' }).click();
	await page.waitForURL(new RegExp(`${WEB_URL}/channels/`));
	const me = await page.evaluate(async () => (await fetch('/api/auth/me')).json());
	expect(JSON.stringify(me)).toContain(teo.did);

	// Once proven, a server without proof doesn't get to answer for them.
	const evil = await hostile(() => forged(teo));
	const landed = await signInThrough(evil.origin, approve);
	evil.close();
	expect(landed.searchParams.get('error')).toMatch(/prove/);
});
