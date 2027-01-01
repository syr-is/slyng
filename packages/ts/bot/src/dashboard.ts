import { createPublicKey, verify, type KeyObject } from 'node:crypto';

/** Who opened a dashboard, as far as the site may say. */
export interface DashboardLaunch {
	type: 'slyng.dashboard-launch/0.1';
	site: string;
	site_key: string;
	audience: string;
	bot: string;
	/** The same each time this person opens something of this bot on this site. */
	private_id: string;
	surface: 'channel' | 'call' | 'dm';
	/** Where it was opened. Not in direct messages, as that would say who opened it. */
	server_id?: string;
	channel_id?: string;
	nonce: string;
	issued_at: string;
	expires_at: string;
	/** Only if the person agreed to share it. */
	profile?: { did: string; username?: string; display_name?: string; avatar?: string };
	signature: string;
}

export interface ExpectedLaunch {
	/** The site your bot is on, such as `https://chat.example`. Never take it from the statement. */
	site: string;
	/** Your dashboard's own origin. */
	audience: string;
	/** Your bot's ID, as in `client.user.id`. */
	bot: string;
	/** The one you made for this browser. Forget it afterwards, so it works only once. */
	nonce: string;
}

export type LaunchProblem =
	| 'invalid'
	| 'wrong_site'
	| 'wrong_audience'
	| 'wrong_bot'
	| 'wrong_nonce'
	| 'expired'
	| 'unknown_key'
	| 'bad_signature';

export class LaunchError extends Error {
	constructor(
		readonly code: LaunchProblem,
		message: string
	) {
		super(message);
		this.name = 'LaunchError';
	}
}

const TYPE = 'slyng.dashboard-launch/0.1';
const REQUIRED = [
	'type',
	'site',
	'site_key',
	'audience',
	'bot',
	'private_id',
	'surface',
	'nonce',
	'issued_at',
	'expires_at',
	'signature'
];
const OPTIONAL = ['server_id', 'channel_id'];
const LONGEST_MS = 5 * 60_000;
/** How far the clocks of the two servers may be apart. */
const CLOCK_MS = 30_000;
const KEEP_KEYS_MS = 5 * 60_000;
const ASK_AGAIN_MS = 30_000;

/**
 * Checks what your page got from the app, and gives it back if all of it is
 * right. Throws a `LaunchError` otherwise. Do this on your server, never in the page.
 */
export async function verifyDashboardLaunch(
	statement: unknown,
	expected: ExpectedLaunch
): Promise<DashboardLaunch> {
	const launch = shape(statement);
	const site = new URL(expected.site).origin;
	const check = (ok: boolean, code: LaunchProblem, message: string) => {
		if (!ok) throw new LaunchError(code, message);
	};
	check(launch.site === site, 'wrong_site', 'The statement is from another site');
	check(
		launch.audience === new URL(expected.audience).origin,
		'wrong_audience',
		'The statement is for another dashboard'
	);
	check(launch.bot === expected.bot, 'wrong_bot', 'The statement is for another bot');
	check(launch.nonce === expected.nonce, 'wrong_nonce', 'The nonce is not the one you made');

	const [from, until, now] = [
		Date.parse(launch.issued_at),
		Date.parse(launch.expires_at),
		Date.now()
	];
	check(
		until > from && until - from <= LONGEST_MS && now >= from - CLOCK_MS && now < until,
		'expired',
		'The statement is too old, or not valid yet'
	);

	const key = await siteKey(site, launch.site_key);
	const { signature, ...signed } = launch;
	check(
		verify(null, Buffer.from(canonical(signed)), key, base58(signature)),
		'bad_signature',
		'The signature is wrong'
	);
	return launch;
}

function shape(statement: unknown): DashboardLaunch {
	const invalid = () => new LaunchError('invalid', "That isn't a dashboard statement");
	if (!statement || typeof statement !== 'object') throw invalid();
	const fields = statement as Record<string, unknown>;
	if (fields.type !== TYPE || REQUIRED.some((name) => typeof fields[name] !== 'string')) {
		throw invalid();
	}
	if (OPTIONAL.some((name) => name in fields && typeof fields[name] !== 'string')) throw invalid();
	const known = ['profile', ...REQUIRED, ...OPTIONAL];
	if (Object.keys(fields).some((name) => !known.includes(name))) {
		throw invalid();
	}
	if ('profile' in fields) {
		const profile = fields.profile as Record<string, unknown> | null;
		if (!profile || typeof profile !== 'object' || typeof profile.did !== 'string') throw invalid();
	}
	return statement as DashboardLaunch;
}

/** RFC 8785, for statements, which only contain text and objects of text. */
function canonical(value: unknown): string {
	if (!value || typeof value !== 'object') return JSON.stringify(value);
	const members = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));
	return `{${members.map(([name, v]) => `${JSON.stringify(name)}:${canonical(v)}`).join(',')}}`;
}

const known = new Map<string, { at: number; keys: Set<string> }>();

async function siteKey(site: string, wanted: string): Promise<KeyObject> {
	const kept = known.get(site);
	const age = kept ? Date.now() - kept.at : Infinity;
	let keys = kept?.keys;
	// Asked again early for a new key, but not each time someone makes one up.
	if (!keys || age > KEEP_KEYS_MS || (!keys.has(wanted) && age > ASK_AGAIN_MS)) {
		keys = await fetchKeys(site);
		known.set(site, { at: Date.now(), keys });
	}
	if (!keys.has(wanted)) throw new LaunchError('unknown_key', "The key isn't one of the site's");
	const raw = base58(wanted);
	if (raw.length !== 34 || raw[0] !== 0xed || raw[1] !== 0x01) {
		throw new LaunchError('unknown_key', "The site's key isn't an Ed25519 key");
	}
	const x = raw.subarray(2).toString('base64url');
	return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' });
}

async function fetchKeys(site: string): Promise<Set<string>> {
	const res = await fetch(`${site}/.well-known/did.json`, {
		redirect: 'error',
		signal: AbortSignal.timeout(10_000)
	});
	if (!res.ok) throw new Error(`${site} didn't give its key: ${res.status}`);
	const document = (await res.json()) as {
		verificationMethod?: { id?: string; publicKeyMultibase?: string }[];
		authentication?: unknown[];
	};
	return new Set(
		(document.verificationMethod ?? [])
			.filter((method) => document.authentication?.includes(method.id))
			.flatMap((method) => method.publicKeyMultibase ?? [])
	);
}

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** Multibase base58btc, which starts with `z`. Empty for anything else. */
function base58(text: string): Buffer {
	if (!/^z[1-9A-HJ-NP-Za-km-z]{1,200}$/.test(text)) return Buffer.alloc(0);
	const digits = text.slice(1);
	let number = 0n;
	for (const digit of digits) number = number * 58n + BigInt(ALPHABET.indexOf(digit));
	const hex = number.toString(16);
	const zeros = /^1*/.exec(digits)![0].length;
	const body = number ? Buffer.from(hex.padStart(hex.length + (hex.length % 2), '0'), 'hex') : [];
	return Buffer.concat([Buffer.alloc(zeros), Buffer.from(body)]);
}
