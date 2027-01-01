import { generateKeyPairSync, sign } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { verifyIdToken, verifyLogoutToken } from '../src/sign-in';

const keys = generateKeyPairSync('ed25519');
const jwk = { ...keys.publicKey.export({ format: 'jwk' }), kid: 'one', alg: 'EdDSA', use: 'sig' };
const LOGOUT = 'http://schemas.openid.net/event/backchannel-logout';
let site: string;
let sites = 0;
let configuration: Record<string, unknown>;

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
function token(claims: object = {}, header: object = {}, key = keys.privateKey) {
	const now = Math.floor(Date.now() / 1000);
	const text = `${part({ alg: 'EdDSA', typ: 'JWT', kid: 'one', ...header })}.${part({
		iss: site,
		sub: 'pid_1',
		aud: 'did:syr:bot',
		iat: now,
		exp: now + 300,
		nonce: 'nonce-1234567890',
		...claims
	})}`;
	return `${text}.${sign(null, Buffer.from(text), key).toString('base64url')}`;
}
const expected = () => ({ site, clientId: 'did:syr:bot', nonce: 'nonce-1234567890' });
const problem = (claims: object, header?: object) =>
	verifyIdToken(token(claims, header), expected()).catch((err) => err.code);

beforeEach(() => {
	// Another site each time, as keys are kept for a while.
	site = `https://chat${sites++}.example`;
	configuration = { issuer: site, jwks_uri: `${site}/oauth/jwks.json` };
	vi.stubGlobal('fetch', async (url: string) =>
		Response.json(url.endsWith('openid-configuration') ? configuration : { keys: [jwk] })
	);
});
afterEach(() => vi.unstubAllGlobals());

it('gives back who signed in', async () => {
	const { sub, slyng_did } = await verifyIdToken(token({ slyng_did: 'did:syr:ines' }), expected());
	expect([sub, slyng_did]).toEqual(['pid_1', 'did:syr:ines']);
});

it('refuses what is for somebody else, old or of another kind', async () => {
	const now = Math.floor(Date.now() / 1000);
	expect(await problem({ iss: 'https://other.example' })).toBe('wrong_site');
	expect(await problem({ aud: 'did:syr:other' })).toBe('wrong_client');
	expect(await problem({ aud: ['did:syr:bot', 'did:syr:other'] })).toBe('wrong_client');
	expect(await problem({ nonce: 'another' })).toBe('wrong_nonce');
	expect(await problem({ nonce: undefined })).toBe('wrong_nonce');
	expect(await problem({ iat: now - 600, exp: now + 600 })).toBe('expired');
	expect(await problem({ iat: now - 200, exp: now - 1 })).toBe('expired');
	expect(await problem({ iat: now + 120 })).toBe('expired');
	expect(await problem({ sub: undefined })).toBe('invalid');
	expect(await problem({}, { alg: 'none' })).toBe('invalid');
	expect(await problem({}, { alg: 'HS256' })).toBe('invalid');
	expect(await problem({}, { typ: 'logout+jwt' })).toBe('invalid');
	expect(await problem({}, { kid: 'two' })).toBe('unknown_key');
	await expect(verifyIdToken('a.b', expected())).rejects.toMatchObject({ code: 'invalid' });
	await expect(verifyIdToken(token(), { ...expected(), nonce: '' })).rejects.toThrow();
});

it('refuses another signature, and a site that points somewhere else for its keys', async () => {
	const other = generateKeyPairSync('ed25519').privateKey;
	await expect(verifyIdToken(token({}, {}, other), expected())).rejects.toMatchObject({
		code: 'bad_signature'
	});
	site = `https://chat${sites++}.example`;
	configuration = { issuer: site, jwks_uri: 'https://elsewhere.example/keys' };
	await expect(verifyIdToken(token(), expected())).rejects.toThrow('describes another site');
});

it('tells logout tokens and ID tokens apart', async () => {
	const claims = { events: { [LOGOUT]: {} }, jti: 'a', nonce: undefined };
	const typ = { typ: 'logout+jwt' };
	const both = { ...claims, aud: ['did:syr:newer', 'did:syr:bot'] };
	expect((await verifyLogoutToken(token(both, typ), expected())).sub).toBe('pid_1');
	const refused = (c: object, h: object) =>
		verifyLogoutToken(token(c, h), expected()).catch((err) => err.code);
	expect(await refused({}, {})).toBe('invalid');
	expect(await refused({}, typ)).toBe('invalid');
	expect(await refused({ ...claims, aud: 'did:syr:other' }, typ)).toBe('wrong_client');
});
