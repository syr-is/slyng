import { core, refused, type Problem } from './core';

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
	/**
	 * The IDs of their friends, only if they agreed to share those too. These are only friends in
	 * the same server who share their own profile with this bot, 200 at most. It can be empty.
	 */
	friends?: string[];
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

/**
 * Checks what your page got from the app, and gives it back if all of it is
 * right. Throws a `LaunchError` otherwise. Do this on your server, never in the page.
 */
export async function verifyDashboardLaunch(
	statement: unknown,
	expected: ExpectedLaunch
): Promise<DashboardLaunch> {
	const text = JSON.stringify(statement) ?? '';
	const { site, audience, bot, nonce } = expected;
	const origins = { site: new URL(site).origin, audience: new URL(audience).origin };
	const key = trying(() =>
		core().statements.readLaunch(text, { ...origins, bot, nonce }, Date.now())
	);
	const keys = await siteKeys(origins.site, key);
	trying(() => core().statements.verifyLaunch(text, keys.has(key)));
	return JSON.parse(text) as DashboardLaunch;
}

function trying<T>(run: () => T): T {
	try {
		return run();
	} catch (error) {
		const { code, message } = refused<Problem>(error);
		throw new LaunchError(code as LaunchProblem, message);
	}
}

const known = new Map<string, { at: number; keys: Set<string> }>();

async function siteKeys(site: string, wanted: string): Promise<Set<string>> {
	const kept = known.get(site);
	const age = kept && Date.now() - kept.at;
	if (kept && !core().statements.keysAreStale(age, kept.keys.has(wanted))) return kept.keys;
	const keys = await fetchKeys(site);
	known.set(site, { at: Date.now(), keys });
	return keys;
}

async function fetchKeys(site: string): Promise<Set<string>> {
	const res = await fetch(`${site}/.well-known/did.json`, {
		redirect: 'error',
		signal: AbortSignal.timeout(10_000)
	});
	if (!res.ok) throw new Error(`${site} didn't give its key: ${res.status}`);
	return new Set(core().statements.launchKeys(await res.text()));
}
