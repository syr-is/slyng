import { canonicalize, decodeMultibase, initCryptoWasm, verify } from '@slyng/idp-crypto';
import { StringRecordId } from 'surrealdb';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SiteKeyService } from '../idp/site-key.service';
import { DashboardService } from './dashboard.service';

const settings: Record<string, string> = { PUBLIC_URL: 'https://chat.example' };
const config = { get: (name: string, other?: string) => settings[name] ?? other } as any;
const crypto = { serverSecret: () => 'a secret only for this test' } as any;

/** One person in direct messages with one bot, and what the database knows of them. */
function site() {
	const stored = new Map<string, unknown>();
	const kv = {
		get: async (ns: string, key: string) => stored.get(`${ns}/${key}`) ?? null,
		set: async (ns: string, key: string, value: unknown) => void stored.set(`${ns}/${key}`, value),
		createIfAbsent: async (ns: string, key: string, value: unknown) => {
			if (!stored.has(`${ns}/${key}`)) stored.set(`${ns}/${key}`, value);
		},
		getAndDelete: async (ns: string, key: string) => {
			const value = stored.get(`${ns}/${key}`) ?? null;
			stored.delete(`${ns}/${key}`);
			return value;
		}
	};
	const world = {
		person: 'did:old:person',
		bots: ['did:old:bot', 'did:old:other'],
		moved: {} as Record<string, string>,
		visit: null as any,
		stranger: false
	};
	const make = () => {
		const siteKey = new SiteKeyService(kv as any, crypto, config);
		const service = new DashboardService(
			config,
			{
				withDashboard: async (dids: string[]) =>
					dids.map((did) => ({
						did,
						dashboard: { name: 'Scores', url: 'https://dash.example/slyng', surfaces: ['dm'] }
					}))
			} as any,
			{ findById: async () => ({ type: 'direct', id: new StringRecordId('channel:a') }) } as any,
			{
				findOne: async () => world.visit,
				create: async (visit: any) => void (world.visit = { id: 'v', ...visit }),
				merge: async (_: unknown, change: any) => void Object.assign(world.visit, change)
			} as any,
			{
				former: (id: string) => Object.entries(world.moved).find(([, to]) => to === id)?.[0] ?? null
			} as any,
			{
				canReadChannels: async (_: string, ids: string[]) => new Set(ids),
				participantsOf: async () => [world.person, ...world.bots]
			} as any,
			{
				getSession: async () => ({
					did: world.person,
					token_expires_at: new Date(Date.now() + 1e6)
				})
			} as any,
			{} as any,
			{ getPublicProfile: async (did: string) => ({ did, username: 'teo' }) } as any,
			kv as any,
			crypto,
			siteKey,
			{ record: vi.fn() } as any,
			{ emitToUser: vi.fn() } as any,
			{ canUseBot: async () => !world.stranger } as any
		);
		return { service, siteKey };
	};
	return { world, make };
}

describe('statements', () => {
	let world: ReturnType<typeof site>['world'];
	let make: ReturnType<typeof site>['make'];
	beforeAll(() => initCryptoWasm());
	beforeEach(() => ({ world, make } = site()));

	async function opened(bot: string, { service } = make()) {
		const user = { did: world.person, session_id: 's' } as any;
		const { path } = await service.open(user, 'channel:a', bot, 'https://dash.example');
		const { grant } = await service.trade(path.split('#')[1]);
		return { service, grant, state: () => service.statement(grant, 'nonce-123') as any };
	}

	it('keep the same private ID when the person and the bot get newer IDs', async () => {
		const before = await (await opened('did:old:bot')).state();
		world.moved = { 'did:old:person': 'did:new:person', 'did:old:bot': 'did:new:bot' };
		world.person = 'did:new:person';
		world.bots = ['did:new:bot', 'did:old:other'];
		const after = await (await opened('did:new:bot')).state();
		expect(after.bot).toBe('did:new:bot');
		expect(after.private_id).toBe(before.private_id);
	});

	it('have another private ID for another bot or person', async () => {
		const { private_id } = await (await opened('did:old:bot')).state();
		const forOther = await (await opened('did:old:other')).state();
		world.person = 'did:someone:else';
		const ofOther = await (await opened('did:old:bot')).state();
		expect(new Set([private_id, forOther.private_id, ofOther.private_id]).size).toBe(3);
	});

	it('name nobody without their consent', async () => {
		const { service, grant, state } = await opened('did:old:bot');
		expect(JSON.stringify(await state())).not.toContain('person');
		await service.answer(grant, true);
		expect((await state()).profile).toEqual({ did: 'did:old:person', username: 'teo' });
		await service.answer(grant, false);
		expect((await state()).profile).toBeUndefined();
	});

	it('are signed with the key the site publishes, also after a restart', async () => {
		const { signature, ...signed } = await (await opened('did:old:bot')).state();
		const document = await make().siteKey.didDocument();
		const [method] = document.verificationMethod;
		expect(document.id).toBe('did:web:chat.example');
		expect(method.publicKeyMultibase).toBe(signed.site_key);
		const key = decodeMultibase(signed.site_key).slice(2);
		expect(await verify(canonicalize(signed), decodeMultibase(signature), key)).toBe(true);
	});

	it('stop for somebody who does not test the sandbox anymore', async () => {
		const { state } = await opened('did:old:bot');
		world.stranger = true;
		await expect(state()).rejects.toThrow();
	});

	it('are not given anymore once the bot is gone', async () => {
		const { state } = await opened('did:old:bot');
		world.bots = [];
		await expect(state()).rejects.toMatchObject({ status: 403 });
	});
});
