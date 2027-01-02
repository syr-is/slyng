import { MAX_DASHBOARD_FRIENDS, stringToRecordId } from '@slyng/types';
import { canonicalize, decodeMultibase, initCryptoWasm, verify } from '@slyng/idp-crypto';
import { StringRecordId } from 'surrealdb';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SiteKeyService } from '../idp/site-key.service';
import { DashboardService } from './dashboard.service';

const settings: Record<string, string> = { PUBLIC_URL: 'https://chat.example' };
const config = { get: (name: string, other?: string) => settings[name] ?? other } as any;
const crypto = { serverSecret: () => 'a secret only for this test' } as any;

/** One person in direct messages with one bot, or in a server with it, and what the database knows of them. */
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
		stranger: false,
		/** The server whose dashboard channel it is, or direct messages. */
		server: null as string | null,
		origin: 'https://dash.example',
		/** What the tables say: each row is one that counts for one of the rules. */
		friendships: [] as { a: string; b: string; status: 'accepted' | 'pending' }[],
		members: [] as { server: string; did: string }[],
		visits: [] as { did: string; bot: string; origin: string; shares: boolean }[],
		blocks: [] as { by: string; whom: string }[]
	};
	const audited: string[] = [];
	const make = () => {
		const siteKey = new SiteKeyService(kv as any, crypto, config);
		const service = new DashboardService(
			config,
			{
				withDashboard: async (dids: string[]) =>
					dids.map((did) => ({
						did,
						dashboard: {
							name: 'Scores',
							url: `${world.origin}/slyng`,
							surfaces: ['dm', 'channel']
						}
					}))
			} as any,
			{
				findById: async () =>
					world.server
						? {
								type: 'dashboard',
								id: new StringRecordId('channel:a'),
								server_id: stringToRecordId.decode(world.server),
								bot_did: world.bots[0]
							}
						: { type: 'direct', id: new StringRecordId('channel:a') }
			} as any,
			{
				findOne: async () => world.visit,
				create: async (visit: any) => void (world.visit = { id: 'v', ...visit }),
				merge: async (_: unknown, change: any) => void Object.assign(world.visit, change),
				findMany: async () => (world.visit?.shares_profile ? [world.visit] : []),
				sharing: async (bot: string, origin: string, people: string[]) =>
					world.visits
						.filter((v) => v.bot === bot && v.origin === origin && v.shares)
						.map((v) => v.did)
						.filter((did) => people.includes(did))
			} as any,
			{
				former: (id: string) =>
					Object.entries(world.moved).find(([, to]) => to === id)?.[0] ?? null,
				current: (id: string) => world.moved[id] ?? id
			} as any,
			{
				canReadChannels: async (_: string, ids: string[]) => new Set(ids),
				participantsOf: async () => [world.person, ...world.bots],
				isAllowed: async () => true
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
			{ record: ({ action }: any) => audited.push(action) } as any,
			{ emitToUser: vi.fn() } as any,
			{ canUseBot: async () => !world.stranger } as any,
			{
				friendsOf: async (did: string) =>
					world.friendships
						.filter((f) => f.status === 'accepted' && [f.a, f.b].includes(did))
						.map((f) => (f.a === did ? f.b : f.a))
			} as any,
			{
				blockedAmong: async (did: string, others: string[]) =>
					world.blocks
						.filter((b) => [b.by, b.whom].includes(did))
						.map((b) => (b.by === did ? b.whom : b.by))
						.filter((other) => others.includes(other))
			} as any,
			{
				membersAmong: async (server: unknown, people: string[]) =>
					world.members
						.filter((m) => m.server === stringToRecordId.encode(server as never))
						.map((m) => m.did)
						.filter((did) => people.includes(did))
			} as any
		);
		return { service, siteKey };
	};
	return { world, make, audited };
}

describe('statements', () => {
	let world: ReturnType<typeof site>['world'];
	let make: ReturnType<typeof site>['make'];
	let audited: string[];
	beforeAll(() => initCryptoWasm());
	beforeEach(() => ({ world, make, audited } = site()));

	async function opened(bot: string, { service } = make()) {
		const user = { did: world.person, session_id: 's' } as any;
		const { path } = await service.open(user, 'channel:a', bot, world.origin);
		const session = await service.trade(path.split('#')[1]);
		const { grant } = session;
		return { service, session, grant, state: () => service.statement(grant, 'nonce-123') as any };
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
		await service.answer(grant, 'profile', true);
		expect((await state()).profile).toEqual({ did: 'did:old:person', username: 'teo' });
		await service.answer(grant, 'profile', false);
		expect((await state()).profile).toBeUndefined();
	});

	describe('about friends', () => {
		const BOT = 'did:old:bot';
		/** Everything that has to be true of a friend in the list. */
		function friend(did: string) {
			world.friendships.push({ a: did, b: world.person, status: 'accepted' });
			world.members.push({ server: 'server:one', did });
			world.visits.push({ did, bot: BOT, origin: world.origin, shares: true });
		}
		beforeEach(() => {
			world.server = 'server:one';
			friend('did:old:mia');
			friend('did:old:ada');
		});

		it('have them only after they agreed to that, and then the profile as well', async () => {
			const { service, grant, state, session } = await opened(BOT);
			expect(session).toMatchObject({ in_server: true, shares_friends: false });
			await service.answer(grant, 'profile', true);
			expect((await state()).friends).toBeUndefined();
			await service.answer(grant, 'profile', false);

			await service.answer(grant, 'friends', true);
			expect(await state()).toMatchObject({
				profile: { did: 'did:old:person' },
				friends: ['did:old:ada', 'did:old:mia']
			});
			expect(audited.slice(-2)).toEqual(['dashboard_share', 'dashboard_share_friends']);
			expect((await opened(BOT)).session).toMatchObject({
				shares_profile: true,
				ask_again_at: null,
				shares_friends: true,
				ask_friends_again_at: null
			});
		});

		const without: [string, () => void][] = [
			['asked, and got no answer yet', () => (world.friendships[0].status = 'pending')],
			['are blocked', () => world.blocks.push({ by: world.person, whom: 'did:old:mia' })],
			['blocked them', () => world.blocks.push({ by: 'did:old:mia', whom: world.person })],
			['are only in another server', () => (world.members[0].server = 'server:two')],
			["don't tell the bot who they are", () => (world.visits[0].shares = false)],
			['only tell another bot', () => (world.visits[0].bot = 'did:old:other')],
			['told it at an older address', () => (world.visits[0].origin = 'https://old.example')],
			['never opened it', () => world.visits.shift()],
			["aren't friends anymore", () => world.friendships.shift()]
		];
		it.each(without)('leave out those who %s', async (_, change) => {
			const { service, grant, state } = await opened(BOT);
			await service.answer(grant, 'friends', true);
			expect((await state()).friends).toHaveLength(2);
			change();
			expect((await state()).friends).toEqual(['did:old:ada']);
		});

		it('never name strangers, and say when there is nobody', async () => {
			world.friendships = [];
			const { service, grant, state } = await opened(BOT);
			await service.answer(grant, 'friends', true);
			expect((await state()).friends).toEqual([]);
		});

		it('have none in direct messages, and nobody can agree to it there', async () => {
			const { service, grant, state } = await opened(BOT);
			await service.answer(grant, 'friends', true);
			world.server = null;
			const direct = await opened(BOT);
			expect(direct.session).toMatchObject({ in_server: false, shares_friends: true });
			expect((await direct.state()).profile).toBeDefined();
			expect((await direct.state()).friends).toBeUndefined();
			await expect(direct.service.answer(direct.grant, 'friends', true)).rejects.toMatchObject({
				status: 400
			});
			world.server = 'server:one';
			expect((await state()).friends).toHaveLength(2);
		});

		it('keep the profile when only the friends are taken back', async () => {
			const { service, grant, state } = await opened(BOT);
			await service.answer(grant, 'friends', true);
			expect(await service.sharedWith(world.person)).toMatchObject([{ shares_friends: true }]);
			await service.setSharing(world.person, BOT, 'friends', false);
			const next = await state();
			expect(next.profile).toBeDefined();
			expect(next.friends).toBeUndefined();
			expect(audited.at(-1)).toBe('dashboard_unshare_friends');
			expect(await service.sharedWith(world.person)).toMatchObject([{ shares_friends: false }]);
			expect((await opened(BOT)).session).toMatchObject({
				ask_again_at: null,
				ask_friends_again_at: expect.any(String)
			});
		});

		it('have neither once the profile is taken back, also when it is shared again', async () => {
			const { service, grant, state } = await opened(BOT);
			await service.answer(grant, 'friends', true);
			await service.setSharing(world.person, BOT, 'profile', false);
			expect(Object.keys(await state())).not.toContain('friends');
			expect((await opened(BOT)).session).toMatchObject({
				ask_again_at: expect.any(String),
				ask_friends_again_at: expect.any(String)
			});
			await service.answer(grant, 'profile', true);
			expect((await state()).profile).toBeDefined();
			expect((await state()).friends).toBeUndefined();
		});

		it('remember a no to one question apart from the other', async () => {
			const { service, grant } = await opened(BOT);
			await service.answer(grant, 'friends', false);
			expect((await opened(BOT)).session).toMatchObject({
				ask_again_at: null,
				ask_friends_again_at: expect.any(String)
			});
			world.visit.friends_refused_at = null;
			await service.answer(grant, 'profile', false);
			expect((await opened(BOT)).session).toMatchObject({
				ask_again_at: expect.any(String),
				ask_friends_again_at: null
			});
		});

		it('have nothing of it at another origin', async () => {
			const first = await opened(BOT);
			await first.service.answer(first.grant, 'friends', true);
			world.origin = 'https://new.example';
			const moved = await opened(BOT);
			expect(moved.session).toMatchObject({ shares_profile: false, shares_friends: false });
			await moved.service.answer(moved.grant, 'friends', true);
			// Nobody else has opened it there yet.
			expect((await moved.state()).friends).toEqual([]);
			// Back again, with the grant from before: that agreement is over.
			world.origin = 'https://dash.example';
			expect((await first.state()).profile).toBeUndefined();
			expect((await first.state()).friends).toBeUndefined();
		});

		it('name friends by the ID they have now, and once', async () => {
			world.moved = { 'did:old:mia': 'did:new:mia' };
			world.friendships.push({ a: 'did:new:mia', b: world.person, status: 'accepted' });
			world.members.push({ server: 'server:one', did: 'did:new:mia' });
			world.visits.push({ did: 'did:new:mia', bot: BOT, origin: world.origin, shares: true });
			const { service, grant, state } = await opened(BOT);
			await service.answer(grant, 'friends', true);
			expect((await state()).friends).toEqual(['did:new:mia', 'did:old:ada']);
		});

		it('end a long list where it still fits into one message', async () => {
			const long = (i: number) => `did:syr:zQm${String(i).padStart(44, '0')}`;
			for (let i = 0; i < MAX_DASHBOARD_FRIENDS + 50; i++) friend(long(i));
			const { service, grant, state } = await opened(BOT);
			await service.answer(grant, 'friends', true);
			const statement = await state();
			expect(statement.friends).toHaveLength(MAX_DASHBOARD_FRIENDS);
			expect(statement.friends).toContain('did:old:ada');
			expect(JSON.stringify(statement).length).toBeLessThan(15_000);
		});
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
