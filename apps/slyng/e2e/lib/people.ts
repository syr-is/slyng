import { randomBytes } from 'node:crypto';
import type { Browser, BrowserContextOptions, Page } from '@playwright/test';
import { API_URL, WEB_URL } from './env';

export interface Reply<T = any> {
	status: number;
	body: T;
}

/** A signed-up account that can call the API directly or open the app. */
export class Person {
	constructor(
		readonly name: string,
		readonly username: string,
		readonly password: string,
		readonly did: string,
		public token: string
	) {}

	/** Goes along with what wants the password again, such as deleting a bot. */
	get sure() {
		return { confirm: { password: this.password } };
	}

	/** Raw call: never throws on a refusal, so tests can assert on the status. */
	async call<T = any>(method: string, path: string, body?: unknown): Promise<Reply<T>> {
		return request<T>(method, path, body, this.token);
	}

	/** Call that must succeed. */
	async ok<T = any>(method: string, path: string, body?: unknown): Promise<T> {
		const res = await this.call<T>(method, path, body);
		if (res.status >= 300) {
			throw new Error(
				`${this.name}: ${method} ${path} → ${res.status} ${JSON.stringify(res.body)}`
			);
		}
		return res.body;
	}

	/** Open the app signed in as this person, in a browser context of its own. */
	async open(
		browser: Browser,
		path = '/channels/@me',
		options: BrowserContextOptions = {}
	): Promise<Page> {
		const context = await browser.newContext({ baseURL: WEB_URL, ...options });
		await context.addInitScript(
			([token]) => {
				// Not in frames of other websites, which wouldn't have it.
				if (window.top !== window) return;
				if (!sessionStorage.getItem('e2e_seeded')) {
					sessionStorage.setItem('e2e_seeded', '1');
					localStorage.setItem('slyng_session', token);
				}
			},
			[this.token]
		);
		await context.addCookies([{ name: 'slyng_session', value: this.token, url: WEB_URL }]);
		const page = await context.newPage();
		await page.goto(path);
		return page;
	}
}

export async function request<T = any>(
	method: string,
	path: string,
	body?: unknown,
	token?: string,
	api = API_URL
): Promise<Reply<T>> {
	const res = await fetch(`${api}/api${path}`, {
		method,
		headers: {
			...(body === undefined ? {} : { 'content-type': 'application/json' }),
			...(token ? { authorization: `Bearer ${token}` } : {})
		},
		body: body === undefined ? undefined : JSON.stringify(body)
	});
	const text = await res.text();
	let parsed: unknown = text;
	try {
		parsed = text ? JSON.parse(text) : null;
	} catch {
		/* not JSON: hand the text back */
	}
	return { status: res.status, body: parsed as T };
}

export async function signUp(name: string, api = API_URL): Promise<Person> {
	const username = `${name.toLowerCase()}_${randomBytes(4).toString('hex')}`;
	const password = `Aa1${randomBytes(12).toString('base64url')}`;
	const reg = await request(
		'POST',
		'/auth/register',
		{ username, password, display_name: name },
		undefined,
		api
	);
	if (reg.status >= 300) throw new Error(`sign-up failed: ${JSON.stringify(reg.body)}`);
	const { body } = await request(
		'POST',
		'/auth/exchange',
		{ code: reg.body.bridge },
		undefined,
		api
	);
	return new Person(name, username, password, reg.body.did, body.session);
}

export interface Space {
	id: string;
	/** Channel name → id. */
	channels: Record<string, string>;
	url(channel: string): string;
}

/** A server owned by `owner`, joined by everyone in `members`. */
export async function makeServer(
	owner: Person,
	members: Person[] = [],
	channels: { name: string; type?: 'text' | 'voice' }[] = [{ name: 'lounge' }]
): Promise<Space> {
	const server = await owner.ok('POST', '/servers', { name: 'Tuesday Repair Club' });
	const invite = await owner.ok('POST', `/servers/${server.id}/invites`, {});
	for (const m of members) await m.ok('POST', `/invites/${invite.code}`, {});
	const ids: Record<string, string> = {};
	for (const c of channels) {
		const made = await owner.ok('POST', `/servers/${server.id}/channels`, { type: 'text', ...c });
		ids[c.name] = made.id;
	}
	return {
		id: server.id,
		channels: ids,
		url: (name) => `/channels/${server.id}/${ids[name]}`
	};
}

/** Send a message and return it. */
export function say(who: Person, channelId: string, content: string) {
	return who.ok('POST', `/channels/${channelId}/messages`, { content });
}

/** Open (or find) the direct message channel between two people. */
export async function openDm(a: Person, b: Person): Promise<string> {
	// Both open it, so that neither gets the other's first message as a request.
	const dm = await a.ok('POST', '/users/@me/channels', { recipient_id: b.did });
	await b.ok('POST', '/users/@me/channels', { recipient_id: a.did });
	return dm.id;
}
