import {
	canonicalize,
	createIdentity,
	encodeMultibase,
	generateDeviceKeypair,
	initCryptoWasm,
	sign,
	signRoot
} from '@slyng/idp-crypto';
import {
	encodeKey,
	idOf,
	isSignedBy,
	makeAction,
	messageBody,
	newSeed,
	seedSigner,
	type AbilityId,
	type Signer
} from '@slyng/key-trees';
import { Permissions, WsOp, type PermissionName } from '@slyng/types';
import { Subject } from 'rxjs';
import { RecordId } from 'surrealdb';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { isStatement } from '../idp/platform.controller';
import { SiteKeyService } from '../idp/site-key.service';
import { ConnectionsService } from './connections.service';
import { GrantsService } from './grants.service';

/* eslint-disable @typescript-eslint/no-explicit-any */
const SITE = 'https://chat.example';
let BOT = '';
const config = { get: (name: string, other?: string) => (name === 'PUBLIC_URL' ? SITE : other) };

/** Rows in memory, with what the repositories in use here offer. */
function table() {
	const rows: any[] = [];
	const fits = (row: any, filters: any) =>
		Object.entries(filters).every(([key, value]) => row[key] === value);
	const live = (row: any) => !row.ended_at && !(row.expires_at && row.expires_at <= new Date());
	return {
		rows,
		create: async (row: any) => {
			if (rows.some((r) => r.key && r.key === row.key)) throw new Error('index already contains');
			const made = { id: new RecordId('row', rows.length), ...row };
			rows.push(made);
			return made;
		},
		findOne: async (filters: any) => rows.find((row) => fits(row, filters)) ?? null,
		findMany: async (filters: any) => rows.filter((row) => fits(row, filters)),
		findLive: async (filters: any) => rows.filter((row) => fits(row, filters) && live(row)),
		findMoved: async () => rows.filter((row) => row.end_reason === 'moved'),
		merge: async (id: any, change: any) =>
			Object.assign(
				rows.find((r) => r.id === id),
				change
			),
		end: async (ids: string[], end_reason: string, ended_at: Date) =>
			rows
				.filter((row) => ids.includes(row.grant_id) && !row.ended_at)
				.map((row) => Object.assign(row, { end_reason, ended_at })),
		take: async (id: any) => {
			const at = rows.findIndex((row) => row.id === id);
			return at >= 0 && !!rows.splice(at, 1);
		},
		touch: async () => {}
	};
}

async function world() {
	const { did, genesis, seed } = person();
	const bot = person();
	BOT = bot.did;
	const delegate = await generateDeviceKeypair();
	const siteKeyOfPerson = encodeKey(delegate.publicKey);
	const text = canonicalize({
		did,
		delegate: siteKeyOfPerson,
		scope: 'platform',
		platform_origin: SITE,
		createdAt: new Date(Date.now() - 60_000).toISOString()
	});
	const approval: any = {
		did,
		public_key: siteKeyOfPerson,
		canonical_delegation: text,
		...signRoot(text, seed)
	};
	const stored = new Map<string, unknown>();
	const kv = {
		get: async (ns: string, key: string) => stored.get(ns + key) ?? null,
		set: async (ns: string, key: string, value: unknown) => void stored.set(ns + key, value),
		createIfAbsent: async (ns: string, key: string, value: unknown) => {
			if (!stored.has(ns + key)) stored.set(ns + key, value);
		}
	};
	const siteKey = new SiteKeyService(
		kv as any,
		{ serverSecret: () => 'a secret only for this test' } as any,
		config as any
	);
	const state = {
		did,
		approval,
		siteAllows: true,
		server: { bots_for_members: undefined as boolean | undefined },
		members: new Set([did, BOT]),
		held: Permissions.READ_MESSAGES | Permissions.SEND_MESSAGES,
		sessions: [{ id: { id: 'session' } }]
	};
	const nonces = new Set<string>();
	const grants = table();
	const revocations = table();
	const actions = table();
	const connectionRows = table();
	const emitToUser = vi.fn();
	const gateway = { emitToUser, leftServer: new Subject<any>() };
	const audit = { record: vi.fn() };
	const servers = {
		findById: async (id: string) => (id === 'server:a' ? state.server : null),
		findByIds: async () => []
	};
	const connections = new ConnectionsService(
		connectionRows as any,
		grants as any,
		servers as any,
		{ getPublicProfile: async () => ({ username: 'helper' }) } as any,
		audit as any,
		gateway as any
	);
	const service = new GrantsService(
		config as any,
		grants as any,
		revocations as any,
		{
			use: async (key: string, nonce: string) =>
				!nonces.has(key + nonce) && !!nonces.add(key + nonce)
		} as any,
		actions as any,
		connections,
		{
			findByPublicKey: async (key: string) => (key === approval.public_key ? approval : null)
		} as any,
		{ findMany: async () => state.sessions } as any,
		{ findOne: async ({ did }: any) => (did === BOT ? { did } : null) } as any,
		servers as any,
		{
			getActiveDelegation: async () => (approval.revoked_at ? null : approval),
			revoked: new Subject(),
			signStatement: async (_: string, statement: any) => ({
				...statement,
				signature: encodeMultibase(await sign(canonicalize(statement), delegate.privateKey))
			})
		} as any,
		{
			history: async (who: string) => ({
				genesis: who === did ? genesis : bot.genesis,
				rotations: []
			})
		} as any,
		siteKey,
		{ botsMayActForMembers: async () => state.siteAllows } as any,
		{
			isAllowed: async (who: string) => state.members.has(who),
			resolveServerId: async () => 'server:a',
			canReadChannels: async (_: string, ids: string[]) => new Set(ids)
		} as any,
		{ computePermissions: async () => state.held } as any,
		{ signedOut: new Subject() } as any,
		{ moved: new Subject() } as any,
		audit as any,
		gateway as any
	);
	service.onModuleInit();
	return {
		service,
		connections,
		state,
		grants,
		revocations,
		actions,
		emitToUser,
		gateway,
		siteKey
	};
}

const person = () => {
	const seed = newSeed();
	const { did, genesis } = createIdentity(seed) as any;
	return { did, genesis, seed };
};

const message = messageBody({ content: 'Hello' } as any);
const target = { server: 'server:a', channel: 'channel:a' };

describe('grants', () => {
	let w: Awaited<ReturnType<typeof world>>;
	let signer: Signer;
	let caller: { bot_did: string };
	beforeAll(() => initCryptoWasm());
	beforeEach(async () => {
		w = await world();
		signer = seedSigner(newSeed());
		caller = { bot_did: BOT };
	});

	const give = (more: { abilities?: AbilityId[]; servers?: string[] | null; key?: string } = {}) =>
		w.service.createBotGrant({
			did: w.state.did,
			bot_did: BOT,
			key: signer.key,
			abilities: ['messages.send'],
			servers: null,
			days: 30,
			...more
		});
	const call = (grant: string, more: object = {}) =>
		makeAction(
			{
				did: w.state.did,
				grant,
				site: SITE,
				action: 'messages.send',
				target,
				body: message,
				...more
			},
			signer
		);
	const use = async (signed: unknown, more: object = {}, who: any = caller) =>
		w.service.accept(signed, who, { action: 'messages.send', target, body: message, ...more });
	const refused = (code: string) => expect.objectContaining({ code });

	it('let a bot act once, with a receipt that the site signed', async () => {
		const grant = await give();
		const signed = await call(idOf(grant));
		const accepted = await use(signed);
		expect(accepted).toMatchObject({ did: w.state.did, bot_did: BOT, holder_kind: 'bot' });
		const row = await w.service.record(accepted, 'message:a');
		expect(isSignedBy(row.receipt, row.receipt.site_key)).toBe(true);
		expect((await w.service.explain(row.action_id))?.result).toEqual({ result: 'verified' });
		await expect(use(signed)).rejects.toEqual(refused('action_repeated'));
	});

	it('are of no use to another bot, and not for another text, place or action', async () => {
		const grant = idOf(await give());
		const signed = await call(grant);
		await expect(use(signed, {}, { bot_did: 'did:syr:zQmOther' })).rejects.toEqual(
			refused('grant_not_found')
		);
		await expect(use(signed, {}, { did: w.state.did, session_id: 'session' })).rejects.toEqual(
			refused('grant_not_found')
		);
		const other = messageBody({ content: 'Bye' } as any);
		await expect(use(signed, { body: other })).rejects.toEqual(refused('action_invalid'));
		await expect(use(signed, { target: { server: 'server:a' } })).rejects.toEqual(
			refused('action_invalid')
		);
		await expect(use(signed, { action: 'messages.delete' })).rejects.toEqual(
			refused('action_invalid')
		);
		const moderate = { action: 'messages.moderate' };
		await expect(use(await call(grant, moderate), moderate)).rejects.toEqual(
			refused('ability_missing')
		);
		await expect(use(await call(grant, { site: 'https://other.example' }))).rejects.toEqual(
			refused('grant_wrong_site')
		);
		// Nothing of that used it up.
		await expect(use(signed)).resolves.toBeTruthy();
	});

	it('never give more than the person, the server and the site allow right now', async () => {
		const grant = idOf(await give());
		const attempt = async () => use(await call(grant));
		w.state.held = Permissions.READ_MESSAGES;
		await expect(attempt()).rejects.toEqual(refused('person_not_allowed'));
		w.state.held |= Permissions.SEND_MESSAGES;
		w.state.server.bots_for_members = false;
		await expect(attempt()).rejects.toEqual(refused('server_not_allowed'));
		w.state.server.bots_for_members = true;
		w.state.siteAllows = false;
		await expect(attempt()).rejects.toEqual(refused('server_not_allowed'));
		w.state.siteAllows = true;
		w.state.members.delete(BOT);
		await expect(attempt()).rejects.toEqual(refused('server_not_allowed'));
		w.state.members.add(BOT).delete(w.state.did);
		await expect(attempt()).rejects.toEqual(refused('person_not_allowed'));
		w.state.members.add(w.state.did);
		await expect(attempt()).resolves.toBeTruthy();
	});

	it('need a named permission for what can be many things', async () => {
		const ban = { action: 'members.moderate', body: null };
		const grant = idOf(await give({ abilities: ['members.moderate'] }));
		await expect(use(await call(grant, ban), ban)).rejects.toEqual(refused('person_not_allowed'));
		const named = { ...ban, permission: 'BAN_MEMBERS' as PermissionName };
		await expect(use(await call(grant, ban), named)).rejects.toEqual(refused('person_not_allowed'));
		w.state.held |= Permissions.BAN_MEMBERS;
		await expect(use(await call(grant, ban), named)).resolves.toBeTruthy();
	});

	it('only work in the servers that were chosen', async () => {
		const grant = idOf(await give({ servers: ['server:a'] }));
		await expect(use(await call(grant))).resolves.toBeTruthy();
		const there = { target: { server: 'server:b', channel: 'channel:b' } };
		await expect(use(await call(grant, there), there)).rejects.toEqual(refused('ability_missing'));
	});

	it('stop when ended, with a signature that says so, and the bot is told', async () => {
		const grant = await give();
		const [connection] = await w.connections.list(w.state.did);
		expect(connection.grants.map((g) => g.id)).toEqual([idOf(grant)]);
		const signed = await call(idOf(grant));
		await w.service.removeConnection(w.state.did, connection.id);
		expect(w.revocations.rows).toHaveLength(1);
		const { statement } = w.revocations.rows[0];
		expect(isSignedBy(statement, grant.issuer)).toBe(true);
		await expect(use(signed)).rejects.toEqual(refused('grant_revoked'));
		expect(w.emitToUser).toHaveBeenCalledWith(BOT, {
			op: WsOp.GRANT_UPDATE,
			d: { state: 'ended', grant_id: idOf(grant), code: 'grant_revoked' }
		});
		expect(await w.connections.list(w.state.did)).toEqual([]);
	});

	it('end when the bot leaves the only server they are for', async () => {
		await give({ servers: ['server:a'] });
		signer = seedSigner(newSeed());
		const everywhere = await give();
		w.gateway.leftServer.next({ server_id: 'server:a', user_id: BOT });
		await vi.waitFor(() => expect(w.revocations.rows).toHaveLength(1));
		expect((await w.grants.findLive({})).map((row: any) => row.grant_id)).toEqual([
			idOf(everywhere)
		]);
	});

	it('run out, and stop with the approval of the site', async () => {
		const grant = idOf(await give());
		w.grants.rows[0].statement = { ...w.grants.rows[0].statement };
		w.state.approval.revoked_at = new Date();
		await expect(use(await call(grant))).rejects.toEqual(refused('grant_revoked'));
		delete w.state.approval.revoked_at;
		vi.useFakeTimers({ now: Date.now() + 31 * 86_400_000, toFake: ['Date'] });
		await expect(use(await call(grant))).rejects.toEqual(refused('grant_expired'));
		vi.useRealTimers();
	});

	it('are refused for a key that was used before, a bot, or a made-up ability', async () => {
		await give();
		await expect(give()).rejects.toThrow('used before');
		await expect(give({ key: w.state.approval.public_key })).rejects.toThrow('used before');
		signer = seedSigner(newSeed());
		await expect(give({ abilities: ['calls.join' as AbilityId] })).rejects.toThrow('at least one');
		await expect(give({ abilities: ['*' as AbilityId] })).rejects.toThrow('at least one');
		await expect(give({ servers: [] })).rejects.toThrow('at least one server');
	});

	it('let a device sign, but only in the session it belongs to', async () => {
		const device = { did: w.state.did, session_id: 'session', key: signer.key, name: 'Laptop' };
		const grant = idOf(await w.service.createDeviceGrant(device));
		const own = { did: w.state.did, session_id: 'session' };
		const signed = await call(grant);
		await expect(use(signed, {}, { ...own, session_id: 'other' })).rejects.toEqual(
			refused('grant_not_found')
		);
		await expect(use(signed, {}, caller)).rejects.toEqual(refused('grant_not_found'));
		await expect(use(signed, {}, own)).resolves.toMatchObject({ holder_kind: 'device' });
		expect(JSON.stringify(w.grants.rows[0].statement)).not.toContain('Laptop');
		w.state.sessions = [];
		expect(await w.service.devicesOf(w.state.did)).toEqual([]);
	});

	it('let the site sign for someone without a device key', async () => {
		const signed = await w.service.signFor(w.state.did, {
			action: 'messages.send',
			target,
			body: message
		});
		const row = await w.service.record(signed!, 'message:a');
		expect((await w.service.explain(row.action_id))?.result).toEqual({ result: 'verified' });
	});

	it("let a bot use its own key, vouched for by the site's key", async () => {
		const grant = idOf(await w.service.createBotKey(BOT, signer.key));
		const accepted = await use(await call(grant, { did: BOT }));
		expect(accepted).toMatchObject({ did: BOT, bot_did: BOT });
		await expect(w.service.createBotKey(BOT, seedSigner(newSeed()).key)).rejects.toThrow('already');
	});
});

it('the site signs no grants or actions that somebody else wrote', () => {
	expect(isStatement({ type: 'syr.grant/0.1' })).toBe(true);
	expect(isStatement(JSON.stringify({ type: 'syr.action/0.1' }))).toBe(true);
	expect(isStatement({ type: 'post', content: 'syr.grant/0.1' })).toBe(false);
	expect(isStatement('a challenge')).toBe(false);
	expect(isStatement('null')).toBe(false);
});
