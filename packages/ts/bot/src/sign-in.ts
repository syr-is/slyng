import { createPublicKey, verify, type KeyObject } from 'node:crypto';

/** Who signed in to your website, as far as they agreed to share it. */
export interface IdToken {
	/** The site. Together with `sub` it names an account on your website. */
	iss: string;
	/** The same each time this person signs in to this website, and only there. */
	sub: string;
	aud: string;
	iat: number;
	exp: number;
	/** When they signed in to Slyng. */
	auth_time?: number;
	nonce: string;
	/** With the scope `slyng.server`: the server they picked. */
	slyng_server?: {
		id: string;
		name: string;
		display_name: string;
		roles: { id: string; name: string }[];
	};
	/** With the scope `slyng.site`: their DID. */
	slyng_did?: string;
}

/** Someone removed your website in their settings. End the sessions of `sub`. */
export interface LogoutToken {
	iss: string;
	sub: string;
	aud: string | string[];
	iat: number;
	exp: number;
	/** Remember it for a few minutes if a second use would matter to you. */
	jti: string;
}

export interface ExpectedToken {
	/** The site you sent the person to, such as `https://chat.example`. Never take it from the token. */
	site: string;
	/** Your client ID, exactly as you sent it. */
	clientId: string;
}

export type SignInProblem =
	| 'invalid'
	| 'wrong_site'
	| 'wrong_client'
	| 'wrong_nonce'
	| 'expired'
	| 'unknown_key'
	| 'bad_signature';

export class SignInError extends Error {
	constructor(
		readonly code: SignInProblem,
		message: string
	) {
		super(message);
		this.name = 'SignInError';
	}
}

const LOGOUT = 'http://schemas.openid.net/event/backchannel-logout';
const OLDEST_S = 5 * 60;
/** How far the clocks of the two servers may be apart. */
const CLOCK_S = 30;
const KEEP_KEYS_MS = 5 * 60_000;
const ASK_AGAIN_MS = 30_000;

/**
 * Checks the `id_token` that `/oauth/token` gave your server, and gives back what
 * it says. Throws a `SignInError` if anything is wrong. Libraries for OpenID
 * Connect do the same.
 */
export async function verifyIdToken(
	token: string,
	expected: ExpectedToken & {
		/** The one you made for this browser. Forget it afterwards, so it works only once. */
		nonce: string;
	}
): Promise<IdToken> {
	const claims = await verified(token, expected, 'JWT');
	check(claims.aud === expected.clientId, 'wrong_client', 'The token is for another website');
	check(
		!!expected.nonce && claims.nonce === expected.nonce,
		'wrong_nonce',
		'The nonce is not the one you made'
	);
	check(!('events' in claims), 'invalid', "That isn't an ID token");
	return claims as unknown as IdToken;
}

/** Checks the `logout_token` that the site sends to your logout address. */
export async function verifyLogoutToken(
	token: string,
	expected: ExpectedToken
): Promise<LogoutToken> {
	const claims = await verified(token, expected, 'logout+jwt');
	check(
		[claims.aud].flat().includes(expected.clientId),
		'wrong_client',
		'The token is for another website'
	);
	const events = claims.events as Record<string, unknown> | undefined;
	check(
		typeof events?.[LOGOUT] === 'object' && typeof claims.jti === 'string' && !('nonce' in claims),
		'invalid',
		"That isn't a logout token"
	);
	return claims as unknown as LogoutToken;
}

function check(ok: boolean, code: SignInProblem, message: string): void {
	if (!ok) throw new SignInError(code, message);
}

async function verified(
	token: string,
	expected: ExpectedToken,
	typ: string
): Promise<Record<string, unknown>> {
	const parts = typeof token === 'string' && token.length < 20_000 ? token.split('.') : [];
	check(parts.length === 3 && parts.every((p) => /^[\w-]+$/.test(p)), 'invalid', 'Not a token');
	const [header, claims] = parts.slice(0, 2).map(read);
	check(
		header.alg === 'EdDSA' && header.typ === typ && typeof header.kid === 'string',
		'invalid',
		'The token is of another kind, or signed in another way'
	);
	const site = new URL(expected.site).origin;
	check(claims.iss === site, 'wrong_site', 'The token is from another site');
	check(typeof claims.sub === 'string' && !!claims.sub, 'invalid', 'The token names nobody');

	const now = Date.now() / 1000;
	const { iat, exp } = claims;
	check(
		typeof iat === 'number' &&
			typeof exp === 'number' &&
			now < exp &&
			now >= iat - CLOCK_S &&
			now <= iat + OLDEST_S + CLOCK_S,
		'expired',
		'The token is too old, or not valid yet'
	);
	const key = await siteKey(site, header.kid as string);
	check(
		verify(null, Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url')),
		'bad_signature',
		'The signature is wrong'
	);
	return claims;
}

function read(part: string): Record<string, unknown> {
	try {
		const value: unknown = JSON.parse(Buffer.from(part, 'base64url').toString());
		if (value && typeof value === 'object' && !Array.isArray(value)) {
			return value as Record<string, unknown>;
		}
	} catch {
		// The same as any other text that isn't a token.
	}
	throw new SignInError('invalid', 'Not a token');
}

const known = new Map<string, { at: number; keys: Map<string, KeyObject> }>();

async function siteKey(site: string, wanted: string): Promise<KeyObject> {
	const kept = known.get(site);
	const age = kept ? Date.now() - kept.at : Infinity;
	let keys = kept?.keys;
	// Asked again early for a new key, but not each time someone makes one up.
	if (!keys || age > KEEP_KEYS_MS || (!keys.has(wanted) && age > ASK_AGAIN_MS)) {
		keys = await fetchKeys(site);
		known.set(site, { at: Date.now(), keys });
	}
	const key = keys.get(wanted);
	if (!key) throw new SignInError('unknown_key', "The key isn't one of the site's");
	return key;
}

async function fetchKeys(site: string): Promise<Map<string, KeyObject>> {
	const get = async (url: string) => {
		const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
		if (!res.ok) throw new Error(`${url} answered ${res.status}`);
		return (await res.json()) as Record<string, unknown>;
	};
	const config = await get(`${site}/.well-known/openid-configuration`);
	const address = String(config.jwks_uri);
	if (config.issuer !== site || !URL.canParse(address) || new URL(address).origin !== site) {
		throw new Error(`${site} describes another site`);
	}
	const { keys } = (await get(address)) as {
		keys?: { kty?: string; crv?: string; x?: string; kid?: string }[];
	};
	return new Map(
		(keys ?? []).flatMap(({ kty, crv, x, kid }) =>
			kty === 'OKP' && crv === 'Ed25519' && x && kid
				? [[kid, createPublicKey({ key: { kty, crv, x }, format: 'jwk' })] as const]
				: []
		)
	);
}
