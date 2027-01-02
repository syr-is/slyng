import { generateKeyPairSync, sign } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { verifyDashboardLaunch } from '../src/dashboard';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58(bytes: Buffer): string {
	let number = BigInt(`0x${bytes.toString('hex')}`);
	let text = '';
	for (; number; number /= 58n) text = ALPHABET[Number(number % 58n)] + text;
	const zeros = bytes.findIndex((b) => b !== 0);
	return `z${'1'.repeat(zeros)}${text}`;
}
function newKey() {
	const { publicKey, privateKey } = generateKeyPairSync('ed25519');
	const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url');
	return { privateKey, id: base58(Buffer.concat([Buffer.from([0xed, 0x01]), raw])) };
}

let site: string;
let sites = 0;
let key = newKey();
let published: string[];
const fetched = vi.fn();
const expected = () => ({
	site,
	audience: 'https://dash.example',
	bot: 'did:syr:bot',
	nonce: 'nonce-12345'
});

/** Signed over names in order, written out by hand and not with the code under test. */
function launch(changes: Record<string, unknown> = {}, by = key) {
	const now = Date.now();
	const statement: Record<string, unknown> = {
		type: 'slyng.dashboard-launch/0.1',
		surface: 'channel',
		site,
		site_key: by.id,
		private_id: 'pid_1',
		nonce: 'nonce-12345',
		issued_at: new Date(now).toISOString(),
		expires_at: new Date(now + 300_000).toISOString(),
		bot: 'did:syr:bot',
		audience: 'https://dash.example',
		...changes
	};
	const text = JSON.stringify(
		Object.fromEntries(Object.entries(statement).sort(([a], [b]) => (a < b ? -1 : 1)))
	);
	return { ...statement, signature: base58(sign(null, Buffer.from(text), by.privateKey)) };
}

beforeEach(() => {
	// Another site each time, as keys are kept for a while.
	site = `https://chat${sites++}.example`;
	key = newKey();
	published = [key.id];
	fetched.mockReset().mockImplementation(async (url: string) => {
		expect(url).toBe(`${site}/.well-known/did.json`);
		return Response.json({
			verificationMethod: published.map((k, i) => ({ id: `#${i}`, publicKeyMultibase: k })),
			authentication: published.map((_, i) => `#${i}`)
		});
	});
	vi.stubGlobal('fetch', fetched);
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it('gives back a statement that is right, with or without a profile', async () => {
	expect((await verifyDashboardLaunch(launch(), expected())).private_id).toBe('pid_1');
	const profile = { avatar: 'https://a.example/ü.png', did: 'did:syr:me', display_name: 'Zoë "Z"' };
	const shared = await verifyDashboardLaunch(launch({ profile }), expected());
	expect(shared.profile).toEqual(profile);
	expect(shared.friends).toBeUndefined();
	for (const friends of [[], ['did:syr:b', 'did:syr:a']]) {
		const launched = await verifyDashboardLaunch(launch({ profile, friends }), expected());
		expect(launched.friends).toEqual(friends);
	}
	const where = { server_id: 'server:1', channel_id: 'channel:1' };
	expect(await verifyDashboardLaunch(launch(where), expected())).toMatchObject(where);
	expect(fetched).toHaveBeenCalledTimes(1);
});

it.each([
	['wrong_audience', { audience: 'https://other.example' }],
	['wrong_bot', { bot: 'did:syr:other' }],
	['wrong_nonce', { nonce: 'nonce-54321' }],
	['wrong_site', { site: 'https://evil.example' }],
	['expired', { expires_at: new Date(Date.now() - 1).toISOString() }],
	['expired', { issued_at: new Date(Date.now() + 120_000).toISOString() }],
	['expired', { expires_at: new Date(Date.now() + 3_600_000).toISOString() }],
	['expired', { issued_at: 'soon' }],
	['invalid', { type: 'slyng.dashboard-launch/9' }],
	['invalid', { admin: 'yes' }],
	['invalid', { profile: 'me' }],
	['invalid', { friends: 'did:syr:b' }],
	['invalid', { friends: [1] }],
	['invalid', { server_id: 1 }]
])('refuses a signed one: %s %o', async (code, changes) => {
	await expect(verifyDashboardLaunch(launch(changes), expected())).rejects.toMatchObject({ code });
});

it('refuses one that was changed after signing', async () => {
	for (const change of [
		{ private_id: 'pid_2' },
		{ profile: { did: 'did:syr:admin' } },
		{ friends: [] }
	]) {
		const code = 'bad_signature';
		const changed = { ...launch(), ...change };
		await expect(verifyDashboardLaunch(changed, expected())).rejects.toMatchObject({ code });
	}
	const broken = { ...launch(), signature: 'z' };
	await expect(verifyDashboardLaunch(broken, expected())).rejects.toMatchObject({
		code: 'bad_signature'
	});
});

it("refuses a good signature with a key that isn't the site's, without asking each time", async () => {
	const forged = launch({}, newKey());
	for (let i = 0; i < 3; i++) {
		await expect(verifyDashboardLaunch(forged, expected())).rejects.toMatchObject({
			code: 'unknown_key'
		});
	}
	expect(fetched).toHaveBeenCalledTimes(1);
});

it('finds out about a new key of the site', async () => {
	await verifyDashboardLaunch(launch(), expected());
	key = newKey();
	published = [key.id];
	vi.useFakeTimers({ now: Date.now() + 31_000, toFake: ['Date'] });
	await verifyDashboardLaunch(launch(), expected());
	expect(fetched).toHaveBeenCalledTimes(2);
});
