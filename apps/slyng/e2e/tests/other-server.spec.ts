import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, type Browser } from '@playwright/test';
import { API_URL, OTHER_API_URL, OTHER_WEB_URL, otherApiEnv, WEB_URL } from '../lib/env';
import { signIn, signUpBefore } from '../lib/older';
import { request, signUp, type Person } from '../lib/people';
import { sql } from '../lib/server';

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

/** Sign in here in a new browser, approving it with the password at home. Returns the session. */
async function signInFrom(browser: Browser, who: Person) {
	const context = await browser.newContext();
	await context.addInitScript(
		([home, token]) => {
			if (location.origin === home) localStorage.setItem('slyng_session', token);
		},
		[OTHER_WEB_URL, who.token]
	);
	const page = await context.newPage();
	await page.goto(`${WEB_URL}/login`);
	await page.getByRole('button', { name: 'Sign in via Syr' }).click();
	await page.getByPlaceholder('syr.example.com').fill(OTHER_WEB_URL);
	await page.getByRole('button', { name: 'Continue' }).click();
	await page.waitForURL(/platform-consent/);
	await page.locator('input[type=password]').fill(who.password);
	await page.getByRole('button', { name: 'Authorize' }).click();
	await page.waitForURL(new RegExp(`${WEB_URL}/channels/`));
	const me = await page.evaluate(async () => (await fetch('/api/auth/me')).json());
	expect(JSON.stringify(me)).toContain(who.did);
}

test('an account on another server signs in here, with proof', async ({ browser }) => {
	const teo = await signUp('Teo', OTHER_API_URL);
	const pretend = async () => {
		const evil = await hostile(() => forged(teo));
		const landed = await signInThrough(evil.origin, approve);
		evil.close();
		return landed.searchParams;
	};

	// Servers from before proofs existed are still believed about newcomers, but
	// not for longer than until the person shows up.
	const code = (await pretend()).get('slyng_bridge');
	const { session } = (await request('POST', '/auth/exchange', { code })).body;
	expect((await request('GET', '/auth/me', undefined, session)).status).toBe(200);
	await signInFrom(browser, teo);
	expect((await request('GET', '/auth/me', undefined, session)).status).toBe(401);
	expect((await pretend()).get('error')).toMatch(/prove/);

	// Replacing the key at home doesn't lock them out here.
	const rotated = await request(
		'POST',
		'/identity/rotate',
		{ mode: 'aegis', password: teo.password },
		teo.token,
		OTHER_API_URL
	);
	expect(rotated.status).toBeLessThan(300);
	await signInFrom(browser, teo);
});

test('an older ID signs in here as before, until its home gives it a new one', async ({
	browser
}) => {
	const at = <T = any>(method: string, path: string, token?: string, body?: unknown) =>
		request<T>(method, path, body, token, OTHER_API_URL);
	const approvals = async (did: string) => {
		const path = `/platform/delegations?did=${encodeURIComponent(did)}`;
		const { body } = await at('GET', path);
		return body.filter((d: any) => d.platform_origin === WEB_URL && !d.revoked_at).length;
	};
	const teo = await signUpBefore('Teo', OTHER_API_URL);
	const { password, username } = teo;
	await signInFrom(browser, teo);
	const rotated = await at('POST', '/identity/rotate', teo.token, { mode: 'aegis', password });
	expect(rotated.status).toBeLessThan(300);
	await signInFrom(browser, teo);
	expect((await at('GET', '/auth/me', teo.token)).body.did).toBe(teo.did);
	expect(await approvals(teo.did)).toBeGreaterThan(0);

	const ada = await signUp('Ada', OTHER_API_URL);
	await sql(`UPDATE local_account SET role = 'ADMIN' WHERE did = '${ada.did}'`, otherApiEnv);
	const allow = (mode: string) =>
		at('PATCH', '/instance/identities', ada.token, { mode, backup_confirmed: true });
	expect((await allow('everyone')).status).toBe(200);
	const { did, token } = await signIn(username, password, undefined, OTHER_API_URL);
	await allow('off');
	expect(did).toMatch(/^did:syr:zQm/);
	expect(await approvals(teo.did)).toBe(0);
	expect(await approvals(did)).toBe(0);

	// Here that is somebody new, and the older account can't be taken over with it.
	await signInFrom(browser, { ...teo, did, token } as Person);
	const [people] = await sql(`SELECT did FROM user WHERE did IN ['${teo.did}', '${did}']`);
	expect(people).toHaveLength(2);
});
