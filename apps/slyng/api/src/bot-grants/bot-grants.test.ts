import {
	idOf,
	makeProof,
	newSeed,
	randomText,
	seedSigner,
	signStatement,
	type GrantRequest
} from '@slyng/key-trees';
import type { PermissionAnswer } from '@slyng/types';
import { RecordId } from 'surrealdb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BotKeyService } from './bot-key.service';
import { RequestsService } from './requests.service';

/* eslint-disable @typescript-eslint/no-explicit-any */
const SITE = 'https://chat.example';
const [INES, TEO, BOT, OWNER] = ['nes', 'Teo', 'Bot', 'Ada'].map((n) => `did:syr:z6Mk${n}`);

function store() {
	const rows = new Map<string, any>();
	const at = (ns: string, key: string) => `${ns} ${key}`;
	return {
		get: async (ns: string, key: string) => rows.get(at(ns, key)) ?? null,
		has: async (ns: string, key: string) => rows.has(at(ns, key)),
		set: async (ns: string, key: string, value: unknown) => void rows.set(at(ns, key), value),
		getAndDelete: async (ns: string, key: string) => {
			const found = rows.get(at(ns, key)) ?? null;
			rows.delete(at(ns, key));
			return found;
		},
		consumeMatching: async (ns: string, key: string, wanted: any) => {
			const fits = rows.get(at(ns, key))?.bot_did === wanted.bot_did;
			return fits && rows.delete(at(ns, key));
		}
	};
}

describe('asking someone', () => {
	const own = seedSigner(newSeed());
	let state: any;
	let service: RequestsService;
	const emitToUser = vi.fn();
	const createBotGrant = vi.fn(async (input: any) => ({ type: 'syr.grant/0.1', ...input }));

	beforeEach(() => {
		vi.clearAllMocks();
		state = { stranger: '', siteAllows: true, isNew: true, url: 'https://bot.example/dashboard' };
		const used = new Set<string>();
		const server = (name: string) => ({ id: new RecordId('server', name), name });
		service = new RequestsService(
			store() as any,
			{
				ownKeyOf: async () => ({ key: own.key }),
				isNewKey: async () => state.isNew,
				createBotGrant,
				grantsFor: async () => []
			} as any,
			{ connect: vi.fn() } as any,
			{ use: async (_: string, nonce: string) => !used.has(nonce) && !!used.add(nonce) } as any,
			{
				findOne: async () => ({ did: BOT, owner_id: OWNER, dashboard: { url: state.url } })
			} as any,
			{ findByIds: async (ids: string[]) => ids.map((id) => server(id.slice(7))) } as any,
			{
				findMany: async ({ user_id }: any) =>
					(user_id === BOT ? ['a', 'b', 'c'] : ['a', 'b']).map((s) => ({
						server_id: new RecordId('server', s)
					})),
				findOne: async () => null
			} as any,
			{ findMany: async () => [] } as any,
			{ isAllowed: async () => true } as any,
			{ botsMayActForMembers: async () => state.siteAllows } as any,
			{
				origin: SITE,
				signStatement: async (s: any) => ({ ...s, signature: 'z' })
			} as any,
			{ getPublicProfile: async () => ({ username: 'someone' }) } as any,
			{ serverSecret: () => 'a secret only for this test' } as any,
			{ current: (did: string) => did, former: () => undefined } as any,
			{ record: vi.fn() } as any,
			{ emitToUser } as any,
			{ changed: vi.fn() } as any,
			{ makerOf: async () => ({ name: 'Maren', team: false }) } as any,
			{ canUse: async (did: string) => did !== state.stranger } as any
		);
	});

	const request = (more: Partial<GrantRequest> = {}, signer = own, now = Date.now()) =>
		signStatement(
			{
				type: 'syr.grant-request/0.1',
				bot: BOT,
				key: seedSigner(newSeed()).key,
				site: SITE,
				person: INES,
				identity: 'site',
				abilities: [
					{ id: 'messages.send', why: 'To post your scores', required: true },
					{ id: 'dms.read', why: 'To remind you', required: false }
				],
				depth: 0,
				suggested_days: null,
				issued_at: new Date(now).toISOString(),
				expires_at: new Date(now + 600_000).toISOString(),
				nonce: randomText(),
				...more
			} as GrantRequest,
			signer
		);
	const answer = (more: Partial<PermissionAnswer> = {}): PermissionAnswer => ({
		identity: 'site',
		abilities: ['messages.send'],
		servers: null,
		days: 30,
		...more
	});

	it('makes the grant from the answer, and tells only the bot', async () => {
		const asked = await request({
			return_to: 'https://bot.example/done?x=1',
			state: 'a b'
		});
		const { id, url } = await service.ask(BOT, asked);
		expect(id).toBe(idOf(asked));
		expect(url).toBe(`${SITE}/permissions/${id}`);
		expect(await service.answerTo(BOT, id)).toBeNull();
		expect(await service.show(INES, id)).toMatchObject({
			creator: { certain: false },
			servers: [{ id: 'server:a' }, { id: 'server:b' }]
		});
		const back = await service.allow(INES, id, answer());
		// Nothing about the answer goes through the browser.
		expect(back).toEqual({ return_to: 'https://bot.example/done?x=1&state=a+b' });
		expect(createBotGrant).toHaveBeenCalledWith({
			did: INES,
			bot_did: BOT,
			key: asked.key,
			abilities: ['messages.send'],
			servers: null,
			days: 30
		});
		expect(emitToUser.mock.calls.map(([who]) => who)).toEqual([BOT]);
		expect(await service.answerTo(BOT, id)).toMatchObject({ state: 'granted' });
		await expect(service.answerTo('did:syr:z6Mkx', id)).rejects.toThrow('run out');
		await expect(service.allow(INES, id, answer())).rejects.toThrow('answered already');
	});

	it('is only for the person it was made for', async () => {
		const { id } = await service.ask(BOT, await request());
		await expect(service.show(TEO, id)).rejects.toThrow('somebody else');
		await expect(service.allow(TEO, id, answer())).rejects.toThrow('somebody else');
		await expect(service.refuse(TEO, id)).rejects.toThrow('somebody else');
		// A sandbox, and she doesn't test it anymore.
		state.stranger = INES;
		await expect(service.show(INES, id)).rejects.toThrow('sandbox');
		await expect(service.allow(INES, id, answer())).rejects.toThrow('sandbox');
	});

	it('refuses requests that are wrong, old or copied', async () => {
		const wrong = async (more: Partial<GrantRequest>) => service.ask(BOT, await request(more));
		const forged = await request({}, seedSigner(newSeed()));
		await expect(service.ask(BOT, forged)).rejects.toMatchObject({ reason: 'bad_signature' });
		await expect(wrong({ bot: TEO })).rejects.toMatchObject({ reason: 'bad_signature' });
		await expect(wrong({ site: 'https://other.example' })).rejects.toMatchObject({
			code: 'grant_wrong_site'
		});
		const late = new Date(Date.now() + 3_600_000).toISOString();
		await expect(wrong({ expires_at: late })).rejects.toMatchObject({ reason: 'bad_time' });
		await expect(wrong({ depth: 1 })).rejects.toThrow('depth');
		await expect(wrong({ return_to: 'https://evil.example/' })).rejects.toThrow('return_to');
		await expect(wrong({ identity: 'private' })).rejects.toThrow();
		await expect(wrong({ abilities: [{ id: '*', why: '', required: true }] })).rejects.toThrow();
		const once = await request();
		await service.ask(BOT, once);
		await expect(service.ask(BOT, once)).rejects.toMatchObject({ code: 'action_repeated' });
		state.isNew = false;
		await expect(wrong({})).rejects.toThrow('used before');
		state.isNew = true;
		state.siteAllows = false;
		await expect(wrong({})).rejects.toMatchObject({ code: 'server_not_allowed' });
	});

	it('gives no more than was asked, and needs what is required', async () => {
		const { id } = await service.ask(BOT, await request({ servers: ['server:a'] }));
		for (const [more, why] of [
			[{ abilities: ['messages.send', 'servers.manage'] }, "didn't ask"],
			[{ abilities: ['dms.read'] }, 'needed'],
			[{ servers: null }, 'asked for'],
			[{ servers: ['server:b'] }, 'both have to be'],
			[{ identity: 'private' }, "didn't ask"]
		] as [any, string][]) {
			await expect(
				service.allow(INES, id, answer({ servers: ['server:a'], ...more }))
			).rejects.toThrow(why);
		}
		expect(createBotGrant).not.toHaveBeenCalled();
		await service.allow(INES, id, answer({ servers: ['server:a'] }));
		expect(createBotGrant).toHaveBeenCalledOnce();
	});

	it('takes no for an answer for an hour, by either ID', async () => {
		const { id } = await service.ask(BOT, await request());
		const { id: open } = await service.ask(BOT, await request());
		await service.refuse(INES, id);
		expect(emitToUser.mock.calls[0][1].d).toEqual({
			state: 'refused',
			request: id,
			code: 'request_refused'
		});
		await expect(service.ask(BOT, await request())).rejects.toMatchObject({
			code: 'request_refused'
		});
		await expect(service.show(INES, open)).rejects.toThrow('answered already');
	});

	it("doesn't tell whose private ID it was that refused", async () => {
		const pid = await service.allow(
			INES,
			(await service.ask(BOT, await request({ identity: 'private', abilities: [] }))).id,
			answer({ identity: 'private', abilities: [] })
		);
		expect(pid).toBeDefined();
		const { person } = JSON.parse(emitToUser.mock.calls[0][1].d.statement);
		const { id } = await service.ask(BOT, await request({ person }));
		await service.refuse(INES, id);
		await expect(service.ask(BOT, await request({ person }))).rejects.toMatchObject({
			code: 'request_refused'
		});
		// By the DID it goes out like any other, and nobody gets to see it.
		const byDid = await service.ask(BOT, await request());
		expect(await service.answerTo(BOT, byDid.id)).toBeNull();
		await expect(service.show(INES, byDid.id)).rejects.toThrow('run out');
	});

	it('gives a signed word on who someone is, without their DID', async () => {
		const { id } = await service.ask(BOT, await request({ identity: 'private', abilities: [] }));
		await service.allow(INES, id, answer({ identity: 'private', abilities: [] }));
		const news = emitToUser.mock.calls[0][1].d;
		expect(news).toMatchObject({ state: 'granted', grant: null });
		expect(JSON.parse(news.statement).person).toMatch(/^pid_/);
		expect(news.statement).not.toContain(INES);
	});
});

describe("a bot's own key", () => {
	const world = () => {
		const rows: any[] = [];
		const live = () => rows.find((row) => !row.end_reason) ?? null;
		const endOne = vi.fn(async (_: string, id: string, options: any) =>
			Object.assign(
				rows.find((row) => row.grant_id === id),
				{ end_reason: options.reason }
			)
		);
		const emitToUser = vi.fn();
		const service = new BotKeyService(
			store() as any,
			{
				ownKeyOf: async () => live(),
				isNewKey: async (key: string) => !rows.some((row) => row.key === key),
				createBotKey: async (_: string, key: string) =>
					void rows.push({ key, grant_id: `g${rows.length}`, statement: { issued_at: 'now' } }),
				endOne
			} as any,
			{
				findMany: async () => rows,
				freeKey: async (id: string) =>
					rows.filter((row) => row.grant_id === id).forEach((row) => (row.key += `#${id}`))
			} as any,
			{ findOne: async () => ({ did: BOT, owner_id: OWNER }) } as any,
			{ origin: SITE } as any,
			{ findById: async () => ({ made_by: OWNER }) } as any,
			{ tell: vi.fn(async () => undefined) } as any,
			{ audience: async () => [OWNER, INES], may: async (did: string) => did === OWNER } as any,
			{
				person: async () => ({ name: 'Scorekeeper' }),
				about: vi.fn(),
				refresh: (dids: string[], d: object) => dids.forEach((did) => emitToUser(did, { d }))
			} as any
		);
		const prove = async (signer = seedSigner(newSeed())) => {
			const { challenge, site } = await service.challenge(BOT);
			return makeProof({ bot: BOT, site, challenge }, signer);
		};
		return { service, rows, prove, endOne, emitToUser };
	};
	const bot = { bot: true } as const;

	it('needs a proof that counts once, and whoever handles its keys hears of it', async () => {
		const { service, prove, emitToUser } = world();
		const proof = await prove();
		const other = { ...proof, key: seedSigner(newSeed()).key };
		await expect(service.register(BOT, bot, { proof: other })).rejects.toThrow("doesn't fit");
		await service.register(BOT, bot, { proof });
		// Not whoever may only look at the bot.
		expect(emitToUser.mock.calls).toEqual([[OWNER, { d: { new_key_for: 'Scorekeeper' } }]]);
		await expect(service.register(BOT, { person: OWNER }, { proof })).rejects.toThrow('too long');
	});

	it('keeps its key when the bot gets a new ID', async () => {
		const { service, rows, prove } = world();
		const key = seedSigner(newSeed());
		await service.register(BOT, bot, { proof: await prove(key) });
		rows[0].end_reason = 'moved';
		await service.register(BOT, bot, { proof: await prove(key) });
		expect(rows.map((row) => row.key)).toEqual([`${key.key}#g0`, key.key]);
	});

	it('can only be replaced by a person, also after it ended', async () => {
		const { service, prove, endOne } = world();
		await service.register(BOT, bot, { proof: await prove() });
		const again = async (by: any, more = {}) =>
			service.register(BOT, by, { proof: await prove(), ...more });
		await expect(again(bot)).rejects.toThrow('had a key before');
		await expect(again(bot, { replace: true })).rejects.toThrow('had a key before');
		await expect(again({ person: OWNER })).rejects.toThrow('has a key already');
		const since = '2027-01-01T00:00:00.000Z';
		await again({ person: OWNER }, { replace: true, compromised_since: since });
		expect(endOne).toHaveBeenCalledWith(BOT, 'g0', {
			reason: 'replaced',
			compromised: { since: new Date(since) }
		});
		await service.remove(BOT, OWNER, {});
		await expect(again(bot)).rejects.toThrow('had a key before');
	});
});
