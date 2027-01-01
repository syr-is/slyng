import { core, refused, type Problem } from './core';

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
	return (await verified(token, 'id', expected)) as IdToken;
}

/** Checks the `logout_token` that the site sends to your logout address. */
export async function verifyLogoutToken(
	token: string,
	expected: ExpectedToken
): Promise<LogoutToken> {
	return (await verified(token, 'logout', expected)) as LogoutToken;
}

async function verified(
	token: string,
	kind: 'id' | 'logout',
	expected: ExpectedToken & { nonce?: string }
): Promise<unknown> {
	const site = new URL(expected.site).origin;
	const wanted = { site, clientId: expected.clientId, nonce: expected.nonce ?? '' };
	const text = typeof token === 'string' ? token : '';
	const kid = trying(() => core().statements.readToken(text, kind, wanted, Date.now()));
	const keys = await siteKeys(site, kid);
	return JSON.parse(trying(() => core().statements.verifyToken(text, kind, wanted, keys.get(kid))));
}

function trying<T>(run: () => T): T {
	try {
		return run();
	} catch (error) {
		const { code, message } = refused<Problem>(error);
		throw new SignInError(code as SignInProblem, message);
	}
}

const known = new Map<string, { at: number; keys: Map<string, string> }>();

async function siteKeys(site: string, wanted: string): Promise<Map<string, string>> {
	const kept = known.get(site);
	const age = kept && Date.now() - kept.at;
	if (kept && !core().statements.keysAreStale(age, kept.keys.has(wanted))) return kept.keys;
	const keys = await fetchKeys(site);
	known.set(site, { at: Date.now(), keys });
	return keys;
}

async function fetchKeys(site: string): Promise<Map<string, string>> {
	const get = async (url: string) => {
		const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
		if (!res.ok) throw new Error(`${url} answered ${res.status}`);
		return res.text();
	};
	const config = JSON.parse(await get(`${site}/.well-known/openid-configuration`));
	const address = String(config.jwks_uri);
	if (config.issuer !== site || !URL.canParse(address) || new URL(address).origin !== site) {
		throw new Error(`${site} describes another site`);
	}
	const keys = core().statements.tokenKeys(await get(address));
	return new Map(keys.map(({ kid, x }) => [kid, x]));
}
