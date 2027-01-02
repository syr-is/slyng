import { decodeMultibase, initCryptoWasm } from '@slyng/idp-crypto';
import type { BotWebsite } from '@slyng/types';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { Subject } from 'rxjs';
import { RecordId } from 'surrealdb';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { hashToken } from '../common/access-token';
import { postPublic } from '../common/post-public';
import { ConnectionsService } from '../grants/connections.service';
import { SiteKeyService } from '../idp/site-key.service';
import { ClaimsService } from './claims.service';
import { LogoutService } from './logout.service';
import { SignInService } from './sign-in.service';
import { WebsiteService } from './website.service';

vi.mock('../common/post-public', () => ({ postPublic: vi.fn() }));

/* eslint-disable @typescript-eslint/no-explicit-any */
const SITE = 'https://chat.example';
const BACK = 'https://bot.example/back';
const config = {
	get: (name: string, other?: string) =>
		({ PUBLIC_URL: SITE, NODE_ENV: 'production' })[name] ?? other
} as any;
const VERIFIER = 'v'.repeat(43);
const challenge = createHash('sha256').update(VERIFIER).digest('base64url');
const basic = (id: string, secret: string) =>
	`Basic ${Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`).toString('base64')}`;
const user = { id: 'did:syr:ines', did: 'did:syr:ines', session_id: 's' } as any;

function site() {
	const stored = new Map<string, any>();
	const kv: any = {
		get: async (type: string, key: string) => stored.get(`${type}/${key}`) ?? null,
		has: async (type: string, key: string) => stored.has(`${type}/${key}`),
		set: async (type: string, key: string, value: unknown) =>
			void stored.set(`${type}/${key}`, value),
		delete: async (type: string, key: string) => void stored.delete(`${type}/${key}`),
		createIfAbsent: async (type: string, key: string, value: unknown) =>
			void (stored.has(`${type}/${key}`) || stored.set(`${type}/${key}`, value)),
		countUp: async (type: string, key: string) => {
			const n = (stored.get(`${type}/${key}`)?.n ?? 0) + 1;
			stored.set(`${type}/${key}`, { n });
			return n;
		}
	};
	const website: BotWebsite = {
		redirect_uris: [BACK, 'http://127.0.0.1/back'],
		client_type: 'confidential',
		backchannel_logout_uri: null
	};
	const bot: any = {
		did: 'did:syr:bot',
		owner_id: 'did:syr:maren',
		website,
		website_secrets: [{ id: '1', hash: hashToken('hush'), created_at: new Date() }]
	};
	const rows: any[] = [];
	let made = 0;
	const fits = (row: any, filters: any) => Object.entries(filters).every(([k, v]) => row[k] === v);
	const connectionTable: any = {
		findOne: async (filters: any) => rows.find((row) => fits(row, filters)) ?? null,
		findMany: async (filters: any) => rows.filter((row) => fits(row, filters)),
		findById: async (id: string) => rows.find((row) => String(row.id) === id) ?? null,
		create: async (row: any) => {
			rows.push({ id: new RecordId('connection', `c${++made}`), ...row });
			return rows.at(-1);
		},
		merge: async (id: unknown, change: any) =>
			Object.assign(
				rows.find((row) => row.id === id),
				change
			),
		take: async (id: unknown) =>
			rows.splice(
				rows.findIndex((row) => row.id === id),
				1
			).length > 0,
		touch: async () => {}
	};
	const servers = { ines: ['server:books', 'server:own'], bot: ['server:books', 'server:other'] };
	const names: Record<string, string> = { 'server:books': 'Book club', 'server:own': 'Own' };
	const memberOf = (did: string) => servers[did === user.did ? 'ines' : 'bot'];
	const rid = (id: string) => new RecordId(id.split(':')[0], id.split(':')[1]);
	const moved: Record<string, string> = {};
	const aliases: any = {
		current: (id: string) => moved[id] ?? id,
		former: (id: string) => Object.keys(moved).find((old) => moved[old] === id) ?? null
	};
	const strangers = new Set<string>();
	const gateway: any = { emitToUser: vi.fn() };
	const audit: any = { record: vi.fn() };
	const profiles: any = {
		getPublicProfile: async (did: string) => {
			if (did === 'did:syr:away') throw new Error('not here');
			return { did, username: did.slice(8), display_name: did === user.did ? 'Ines' : 'Umpire' };
		}
	};
	const news: any = {
		about: vi.fn(),
		madeBy: async (did: string) => ({ made_by: { did, name: 'Maren' } }),
		ownerOf: async () => ({ team: null, person: bot.owner_id })
	};
	const users: any = { findOne: async () => ({ syr_instance_url: SITE }) };
	const crypto: any = { serverSecret: () => 'a secret only for this test' };
	const siteKey = new SiteKeyService(kv, crypto, config);
	const websites = new WebsiteService(
		config,
		{
			findOne: async (filters: any) => (fits(bot, filters) ? bot : null),
			merge: async (_: unknown, change: any) => Object.assign(bot, change)
		} as any,
		aliases,
		news
	);
	const claims = new ClaimsService(
		config,
		users,
		profiles,
		{
			findById: async (id: RecordId) => ({ id, name: names[String(id)] }),
			findByIds: async (ids: RecordId[]) => ids.map((id) => ({ id, name: names[String(id)] }))
		} as any,
		{
			findMany: async ({ user_id }: any) =>
				memberOf(user_id).map((id) => ({ server_id: rid(id), user_id })),
			findOne: async () => ({ role_ids: [rid('role:hosts')] })
		} as any,
		{
			findByIds: async (ids: RecordId[]) => ids.map((id) => ({ id, name: 'Hosts', position: 1 }))
		} as any,
		{ isAllowed: async (did: string, id: string) => memberOf(did).includes(id) } as any,
		aliases,
		crypto
	);
	const connections = new ConnectionsService(
		connectionTable,
		{} as any,
		{} as any,
		profiles,
		audit,
		gateway
	);
	const signIn = new SignInService(
		config,
		websites,
		claims,
		connections,
		{
			getSession: async () => ({ created_at: new Date(1_800_000_000_000) }),
			signedOut: new Subject()
		} as any,
		users,
		profiles,
		kv,
		siteKey,
		news,
		{ canUseBot: async () => !strangers.has(user.did) } as any
	);
	const logout = new LogoutService(config, connections, websites, claims, aliases, siteKey);
	return {
		signIn,
		websites,
		connections,
		logout,
		claims,
		siteKey,
		bot,
		rows,
		servers,
		moved,
		strangers,
		stored
	};
}

let on: ReturnType<typeof site>;
beforeAll(() => initCryptoWasm());
beforeEach(() => void (on = site()));

const query = (changes: Record<string, string | null> = {}) => {
	const fields: Record<string, string | null> = {
		response_type: 'code',
		client_id: 'did:syr:bot',
		redirect_uri: BACK,
		scope: 'openid',
		state: 'state-0123456789',
		nonce: 'nonce-0123456789',
		code_challenge: challenge,
		code_challenge_method: 'S256',
		...changes
	};
	return new URLSearchParams(
		Object.entries(fields).filter((pair): pair is [string, string] => pair[1] !== null)
	).toString();
};
const approve = async (q = query(), servers: string[] | null = null) => {
	const next = await on.signIn.answer(user, {
		query: q,
		did: user.did,
		answer: { servers, days: 30 }
	});
	if (next.step !== 'return') throw new Error(next.step);
	return new URL(next.url).searchParams;
};
const client = () => on.signIn.client(basic('did:syr:bot', 'hush'), {});
const swap = async (code: string | null, changes: object = {}) =>
	on.signIn.exchange(await client(), {
		grant_type: 'authorization_code',
		code,
		redirect_uri: BACK,
		code_verifier: VERIFIER,
		...changes
	});
const errorOf = (work: Promise<unknown>) =>
	work.then(
		() => 'fine',
		(err) => err.error ?? err.message
	);
const back = async (changes: Record<string, string | null>) => {
	const url = new URL(await on.signIn.authorize(query(changes)), SITE);
	return url.origin === SITE ? 'page' : url.searchParams.get('error');
};

it('signs an ID token that fits the published key and says no more than was approved', async () => {
	const params = await approve();
	expect(params.get('state')).toBe('state-0123456789');
	expect(params.get('iss')).toBe(SITE);
	const { id_token, scope, expires_in, access_token } = await swap(params.get('code'));
	expect([scope, expires_in]).toEqual(['openid', 3600]);

	const [header, body, signature] = id_token.split('.');
	const { keys } = await on.siteKey.jwks();
	const key = createPublicKey({ key: keys[0], format: 'jwk' });
	expect(
		verify(null, Buffer.from(`${header}.${body}`), key, Buffer.from(signature, 'base64url'))
	).toBe(true);
	expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({
		alg: 'EdDSA',
		typ: 'JWT',
		kid: keys[0].kid
	});
	// The same key as in the DID document.
	const did = await on.siteKey.didDocument();
	expect(
		Buffer.from(decodeMultibase(did.verificationMethod[0].publicKeyMultibase).slice(2))
	).toEqual(Buffer.from(keys[0].x, 'base64url'));
	const claims = JSON.parse(Buffer.from(body, 'base64url').toString());
	expect(claims).toMatchObject({ iss: SITE, aud: 'did:syr:bot', nonce: 'nonce-0123456789' });
	expect(claims.auth_time).toBe(1_800_000_000);
	expect(claims.exp - claims.iat).toBe(300);
	expect(claims.sub).toMatch(/^pid_/);
	expect(JSON.stringify(claims)).not.toMatch(/ines/i);
	expect(await on.signIn.userinfo(`Bearer ${access_token}`)).toEqual({ sub: claims.sub });
});

it('tells the website what is wrong with a request, if the address is its own', async () => {
	expect(await back({})).toBe('page');
	expect(await back({ response_type: 'token' })).toBe('unsupported_response_type');
	expect(await back({ scope: 'slyng.site' })).toBe('invalid_scope');
	expect(await back({ scope: 'openid slyng.root' })).toBe('invalid_scope');
	expect(await back({ scope: 'openid slyng.site slyng.server' })).toBe('invalid_scope');
	for (const wrong of [
		{ response_type: null },
		{ state: null },
		{ state: 'short' },
		{ nonce: null },
		{ code_challenge: null },
		{ code_challenge_method: null },
		{ code_challenge_method: 'plain' },
		{ response_mode: 'fragment' },
		{ prompt: 'login' },
		{ request: 'a.b.c' },
		{ max_age: '0' }
	]) {
		expect(await back(wrong as any), JSON.stringify(wrong)).toBe('invalid_request');
	}
});

it('never sends anyone to an address that was not registered', async () => {
	for (const wrong of [
		{ client_id: 'did:syr:nobody' },
		{ client_id: null },
		{ redirect_uri: null },
		{ redirect_uri: `${BACK}/` },
		{ redirect_uri: 'https://evil.example/back', scope: 'nonsense' }
	]) {
		await expect(on.signIn.authorize(query(wrong as any))).rejects.toMatchObject({ status: 400 });
	}
	await expect(
		on.signIn.authorize(`${query()}&redirect_uri=https%3A%2F%2Fevil.example`)
	).rejects.toMatchObject({ status: 400 });
});

it('takes a code once, in time, and only for what it was made for', async () => {
	const code = async () => (await approve()).get('code');
	expect(await errorOf(swap('made-up'))).toBe('invalid_grant');
	expect(await errorOf(swap(await code(), { redirect_uri: 'http://127.0.0.1/back' }))).toBe(
		'invalid_grant'
	);
	// A wrong guess uses it up.
	const guessed = await code();
	expect(await errorOf(swap(guessed, { code_verifier: 'w'.repeat(43) }))).toBe('invalid_grant');
	expect(await errorOf(swap(guessed))).toBe('invalid_grant');
	expect(await errorOf(swap(await code(), { code_verifier: undefined }))).toBe('invalid_request');
	expect(await errorOf(swap(await code(), { grant_type: 'password' }))).toBe(
		'unsupported_grant_type'
	);

	const late = await code();
	vi.useFakeTimers({ now: Date.now() + 61_000 });
	expect(await errorOf(swap(late))).toBe('invalid_grant');
	vi.useRealTimers();
});

it('ends what came from a code when it is used again, also at the same moment', async () => {
	const code = (await approve()).get('code');
	const { access_token } = await swap(code);
	expect(await errorOf(swap(code))).toBe('invalid_grant');
	expect(await errorOf(on.signIn.userinfo(`Bearer ${access_token}`))).toBe('invalid_token');

	const other = (await approve()).get('code');
	const both = await Promise.allSettled([swap(other), swap(other)]);
	for (const one of both) {
		if (one.status === 'rejected') continue;
		const token = one.value.access_token;
		expect(await errorOf(on.signIn.userinfo(`Bearer ${token}`))).toBe('invalid_token');
	}
	expect(both.filter((one) => one.status === 'fulfilled').length).toBeLessThan(2);
});

it('knows a website by its secret, and one without a server by its name alone', async () => {
	const as = (header: string | undefined, fields = {}) => errorOf(on.signIn.client(header, fields));
	expect(await as(basic('did:syr:bot', 'hush'))).toBe('fine');
	for (const [header, fields] of [
		[basic('did:syr:bot', 'wrong')],
		[basic('did:syr:nobody', 'hush')],
		[undefined, { client_id: 'did:syr:bot' }],
		[undefined, { client_id: 'did:syr:bot', client_secret: 'hush' }],
		[basic('did:syr:bot', 'hush'), { client_id: 'did:syr:other' }],
		['Bearer hush', { client_id: 'did:syr:bot' }]
	] as [string | undefined, object?][]) {
		expect(await as(header, fields), JSON.stringify([header, fields])).toBe('invalid_client');
	}
	on.bot.website.client_type = 'public';
	expect(await as(undefined, { client_id: 'did:syr:bot' })).toBe('fine');
	expect(await as(basic('did:syr:bot', 'hush'))).toBe('invalid_client');
});

it('remembers an approval for the same or less, and for the same address', async () => {
	const step = async (changes = {}) => {
		const next = await on.signIn.ask(user, query(changes));
		return next.step === 'return'
			? (new URL(next.url).searchParams.get('error') ?? 'code')
			: next.step;
	};
	expect(await step({ prompt: 'none' })).toBe('consent_required');
	expect(await step()).toBe('ask');
	await approve(query({ scope: 'openid slyng.site' }));
	expect(await step()).toBe('code');
	expect(await step({ scope: 'openid slyng.site', prompt: 'none' })).toBe('code');
	expect(await step({ scope: 'openid slyng.server' })).toBe('ask');
	expect(await step({ prompt: 'consent' })).toBe('ask');
	// Any program on the computer could be listening there.
	expect(await step({ redirect_uri: 'http://127.0.0.1:5123/back' })).toBe('ask');
	on.bot.website.redirect_uris.push('https://moved.example/back');
	expect(await step({ redirect_uri: 'https://moved.example/back' })).toBe('ask');

	const nobody = await on.signIn.signedOut(query({ prompt: 'none' }));
	expect(nobody).toMatchObject({ url: expect.stringContaining('error=login_required') });
	expect(await on.signIn.signedOut(query())).toEqual({ step: 'login' });
});

it('shows one server, where both are, and only as long as they are', async () => {
	const q = query({ scope: 'openid slyng.server' });
	const asked = await on.signIn.ask(user, q);
	expect(asked).toMatchObject({
		ask: {
			origin: 'https://bot.example',
			creator: { name: 'maren@chat.example', certain: true },
			servers: [{ id: 'server:books', name: 'Book club' }]
		}
	});
	await expect(approve(q, ['server:own'])).rejects.toThrow('Pick a server');
	await expect(approve(q, null)).rejects.toThrow('Pick a server');
	const { access_token } = await swap((await approve(q, ['server:books'])).get('code'));
	expect(await on.signIn.userinfo(`Bearer ${access_token}`)).toMatchObject({
		slyng_server: {
			id: 'server:books',
			name: 'Book club',
			display_name: 'Ines',
			roles: [{ id: 'role:hosts', name: 'Hosts' }]
		}
	});
	on.servers.ines = [];
	expect(await errorOf(on.signIn.userinfo(`Bearer ${access_token}`))).toBe('invalid_token');
	expect((await on.signIn.ask(user, q)).step).toBe('ask');
});

it('ends tokens with the connection, the website, and when the website asks', async () => {
	const fresh = async () => (await swap((await approve()).get('code'))).access_token;
	const works = (token: string) => errorOf(on.signIn.userinfo(`Bearer ${token}`));
	const revoked = await fresh();
	await on.signIn.revoke(await client(), { token: revoked });
	await on.signIn.revoke(await client(), { token: 'unknown' });
	expect(await works(revoked)).toBe('invalid_token');

	const removed = await fresh();
	const waiting = (await approve()).get('code');
	await on.connections.remove(on.rows[0]);
	expect(await works(removed)).toBe('invalid_token');
	expect(await errorOf(swap(waiting))).toBe('invalid_grant');
	const again = await fresh();
	expect(await works(removed)).toBe('invalid_token');
	expect(await works(again)).toBe('fine');
	on.bot.website = null;
	expect(await works(again)).toBe('invalid_token');
});

it('lets nobody sign in to a sandbox they neither make nor test', async () => {
	on.strangers.add(user.did);
	await expect(on.signIn.ask(user, query())).rejects.toThrow('sandbox');
	await expect(approve()).rejects.toThrow('sandbox');
	expect(on.rows).toHaveLength(0);
});

it('refuses another account than the one that was asked, and a no gives nothing', async () => {
	const answer = { servers: null, days: 30 as const };
	await expect(
		on.signIn.answer(user, { query: query(), did: 'did:syr:teo', answer })
	).rejects.toMatchObject({ status: 409 });
	const no = await on.signIn.answer(user, { query: query(), did: user.did, answer: null });
	expect(no).toMatchObject({ url: expect.stringContaining('error=access_denied') });
	expect(on.rows).toEqual([]);
});

it('keeps the account and the client ID when the bot gets a new ID', async () => {
	const sub = async (client_id: string) => {
		const { access_token } = await on.signIn.exchange(
			await on.signIn.client(basic(client_id, 'hush'), {}),
			{
				grant_type: 'authorization_code',
				code: (await approve(query({ client_id }))).get('code'),
				redirect_uri: BACK,
				code_verifier: VERIFIER
			}
		);
		return (await on.signIn.userinfo(`Bearer ${access_token}`)).sub;
	};
	const before = await sub('did:syr:bot');
	on.moved['did:syr:bot'] = on.bot.did = on.rows[0].bot_did = 'did:syr:newer';
	expect(await sub('did:syr:bot')).toBe(before);
	expect(await sub('did:syr:newer')).toBe(before);
});

it('makes two secrets, shows them once, and keeps only their hashes', async () => {
	on.bot.website_secrets = [];
	const add = () => on.websites.addSecret('did:syr:maren', 'did:syr:bot');
	const { secret } = await add();
	await add();
	await expect(add()).rejects.toThrow('up to 2');
	expect(JSON.stringify(on.bot)).not.toContain(secret);
	const view = await on.websites.view('did:syr:bot');
	expect(JSON.stringify(view)).not.toContain(on.bot.website_secrets[0].hash);
	expect(on.websites.isReally(on.bot, secret)).toBe(true);
	await on.websites.removeSecret('did:syr:maren', 'did:syr:bot', view.secrets[0].id);
	expect(on.websites.isReally(on.bot, secret)).toBe(false);
});

it('tells a website when someone removes it, under both IDs of the bot, and tries again', async () => {
	const send = vi.mocked(postPublic).mockReset().mockResolvedValueOnce(503).mockResolvedValue(204);
	on.bot.website.backchannel_logout_uri = 'https://bot.example/out';
	const { access_token } = await swap((await approve()).get('code'));
	const { sub } = await on.signIn.userinfo(`Bearer ${access_token}`);
	on.moved['did:syr:bot'] = on.bot.did = on.rows[0].bot_did = 'did:syr:newer';
	await on.logout.tell(on.rows[0], [0, 1, 1]);
	expect(send).toHaveBeenCalledTimes(2);
	const [url, form, options] = send.mock.calls[1];
	expect([url.href, options]).toEqual(['https://bot.example/out', { allowPrivate: false }]);
	const [header, claims] = (form as Record<string, string>).logout_token
		.split('.')
		.slice(0, 2)
		.map((part) => JSON.parse(Buffer.from(part, 'base64url').toString()));
	expect(header.typ).toBe('logout+jwt');
	expect(claims).toMatchObject({
		iss: SITE,
		sub,
		aud: ['did:syr:newer', 'did:syr:bot'],
		events: { 'http://schemas.openid.net/event/backchannel-logout': {} }
	});
	expect(claims).not.toHaveProperty('nonce');

	on.bot.website.backchannel_logout_uri = 'https://chat.example/out';
	await on.logout.tell(on.rows[0], [0]);
	expect(send).toHaveBeenCalledTimes(2);
});
