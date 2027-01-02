import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RecordId } from 'surrealdb';
import { APPLY_AGAIN_MS, WsOp, stringToRecordId, type ApplicationUpdate } from '@slyng/types';
import { ApplicationNewsService } from './application-news.service';
import { ApplicationService } from './application.service';
import { ServerListService } from './server-list.service';
import { memberView, type Admission, type ServerRow } from './server.repository';
import { ServerService } from './server.service';

const OWNER = 'did:syr:maren';
const TEO = 'did:syr:teo';
const WICK = 'did:syr:wick';
const ADMIN = 'did:syr:ada';
const SERVER = 'server:club';
const same = (a: unknown, b: unknown) => String(a) === String(b);

/** A table in memory, as far as these services use one. */
function table<T extends Record<string, unknown>>(name: string, rows: T[] = []) {
	const matching = (filter: Record<string, unknown>) =>
		rows.filter((row) => Object.entries(filter).every(([key, value]) => same(row[key], value)));
	return {
		rows,
		findById: async (id: unknown) => rows.find((row) => same(row.id, id)) ?? null,
		findByIds: async (ids: unknown[]) => rows.filter((row) => ids.some((id) => same(id, row.id))),
		findOne: async (filter: Record<string, unknown>) => matching(filter)[0] ?? null,
		findMany: async (filter: Record<string, unknown>) => [...matching(filter)].reverse(),
		findPage: async (filter: Record<string, unknown>) => {
			const items = matching(filter);
			return { items, total: items.length };
		},
		create: async (row: object) => {
			const made = { id: new RecordId(name, `n${rows.length}`), ...row } as unknown as T;
			rows.push(made);
			return made;
		},
		merge: async (id: unknown, data: object) =>
			Object.assign(rows.find((row) => same(row.id, id)) as T, data),
		deleteWhere: async () => {}
	};
}

function setup() {
	const servers = table('server', [
		{
			id: new RecordId('server', 'club'),
			name: 'Tea Club',
			description: 'About tea',
			owner_id: OWNER,
			member_count: 1,
			listed: true,
			tags: ['tea']
		} as unknown as ServerRow
	]);
	const club = servers.rows[0];
	const members = {
		...table('server_member', [
			{ id: new RecordId('server_member', 'o'), server_id: club.id, user_id: OWNER }
		]),
		/** The same rules as the transaction, which needs a database. */
		admit: async (row: { user_id: string }, how: Admission) => {
			if ('application' in how) {
				const open = applications.rows.find((a) => same(a.id, how.application));
				if (open?.status !== 'open') return 'answered';
				Object.assign(open, how.decision);
			} else if (!('bot' in how) && club.applications) return 'applications';
			if (members.rows.some((m) => m.user_id === row.user_id)) return 'already';
			members.rows.push(row as never);
			club.member_count++;
			const code = 'invite' in how && how.invite;
			const invite = invites.rows.find((i) => i.code === code);
			if (invite) invite.uses++;
			for (const a of applications.rows) {
				if (!('application' in how) && a.user_id === row.user_id && a.status === 'open')
					a.status = 'withdrawn';
			}
			return 'in';
		}
	};
	const apps = table<Record<string, any>>('server_application');
	const applications = {
		...apps,
		findOpen: (server_id: RecordId, user_id: string) =>
			apps.findOne({ server_id, user_id, status: 'open' }),
		historyOf: (server_id: RecordId, user_id: string) => apps.findMany({ server_id, user_id }),
		add: async (row: object, nth: number) =>
			apps.rows.some((a) => a.nth === nth && a.user_id === (row as { user_id: string }).user_id)
				? null
				: apps.create({ ...row, nth }),
		close: async (id: RecordId, data: object) => {
			const open = apps.rows.find((a) => same(a.id, id) && a.status === 'open');
			return open ? Object.assign(open, data) : null;
		}
	};
	const invites = table('server_invite', [
		{
			id: new RecordId('server_invite', 'i'),
			server_id: club.id,
			code: 'tea',
			uses: 0,
			max_uses: 1,
			expires_at: null as Date | null,
			target_kind: 'open',
			target_value: null as string | null
		}
	]);
	const bans = table<Record<string, unknown>>('server_ban');
	const sent: { to: string; op: number; d: ApplicationUpdate }[] = [];
	const gateway = {
		emitToUser: (to: string, event: { op: number; d: ApplicationUpdate }) =>
			sent.push({ to, ...event }),
		emitToServer: vi.fn(),
		emitToEveryone: vi.fn()
	};
	const audit = { record: vi.fn(async () => {}) };
	const users = { findOne: async ({ did }: { did: string }) => ({ did }) };
	const roles = { peopleWith: async () => [OWNER] };
	const tell = vi.fn(async () => {});
	const none = { findOne: async () => null, deleteWhere: async () => {} };
	const as = <T>(value: T) => value as never;

	const news = new ApplicationNewsService(
		as(servers),
		as(applications),
		as(users),
		as(roles),
		as(gateway)
	);
	const service = new ServerService(
		as(servers),
		as(members),
		as(none),
		as(invites),
		as(bans),
		as(none),
		as(none),
		as(none),
		as(none),
		as(none),
		as(roles),
		as(users),
		as(audit),
		as({ canUse: async () => false }),
		as(applications),
		news,
		as(gateway)
	);
	const list = new ServerListService(
		as(servers),
		as(members),
		as(bans),
		as(applications),
		service,
		as({ isAdmin: async (did: string) => did === ADMIN }),
		as(audit),
		as(audit),
		as(gateway)
	);
	const applying = new ApplicationService(
		as(applications),
		as(servers),
		as(members),
		as(bans),
		service,
		news,
		as(audit),
		as({ tell })
	);
	const isIn = (did: string) => members.rows.filter((m) => m.user_id === did).length;
	return { club, invites, bans, apps, sent, gateway, audit, tell, service, list, applying, isIn };
}

let t: ReturnType<typeof setup>;
beforeEach(() => {
	t = setup();
});
const waiting = (who = TEO, invite_code?: string) =>
	t.applying.apply(who, SERVER, {
		answers: (t.club.questions ?? []).map(() => 'Because'),
		invite_code
	});

describe('joining from the list', () => {
	it('is one press, and nothing more the second time', async () => {
		expect(await t.list.join(TEO, SERVER)).toEqual({ server_id: SERVER, already_member: false });
		expect(await t.list.join(TEO, SERVER)).toEqual({ server_id: SERVER, already_member: true });
		expect([t.isIn(TEO), t.club.member_count]).toEqual([1, 2]);
	});

	it('answers the same for a server that is not listed and one that is not there', async () => {
		t.club.listed = false;
		const answers = await Promise.all(
			[SERVER, 'server:nothing', 'nonsense'].map((id) =>
				t.list.join(TEO, id).catch((err) => err.getResponse())
			)
		);
		expect(answers[0]).toMatchObject({ statusCode: 404 });
		expect(answers[1]).toEqual(answers[0]);
		expect(answers[2]).toEqual(answers[0]);
		await expect(waiting()).rejects.toMatchObject({ status: 404 });
	});

	it('refuses whoever is banned', async () => {
		await t.bans.create({ server_id: t.club.id, user_id: TEO, active: true });
		await expect(t.list.join(TEO, SERVER)).rejects.toMatchObject({ status: 403 });
		t.club.applications = true;
		await expect(waiting()).rejects.toMatchObject({ status: 403 });
		expect(t.isIn(TEO)).toBe(0);
	});
});

describe('the list', () => {
	it('needs a description, and takes no test servers', async () => {
		t.club.listed = false;
		t.club.description = ' ';
		await expect(t.list.setListing(OWNER, SERVER, { listed: true })).rejects.toThrow('description');
		t.club.description = 'About tea';
		t.club.sandbox_did = 'did:syr:bot';
		await expect(t.list.setListing(OWNER, SERVER, { listed: true })).rejects.toThrow('Test servers');
		t.club.sandbox_did = null;
		expect(await t.list.setListing(OWNER, SERVER, { listed: true })).toMatchObject({ listed: true });
		await expect(t.service.update(SERVER, OWNER, { description: '' })).rejects.toThrow('description');
	});

	it('stays without a server that an admin took off', async () => {
		await expect(t.list.setBlocked(OWNER, SERVER, true)).rejects.toMatchObject({ status: 403 });
		await t.list.setBlocked(ADMIN, SERVER, true);
		await expect(t.list.setListing(OWNER, SERVER, { listed: true })).rejects.toMatchObject({
			status: 403
		});
		await t.list.setBlocked(ADMIN, SERVER, false);
		await t.list.setListing(OWNER, SERVER, { listed: true });
		expect(t.club.listed).toBe(true);
		expect(t.gateway.emitToEveryone).toHaveBeenCalledTimes(3);
	});

	it('says in the audit log what changed, and tells members nothing of it', async () => {
		await t.list.setListing(OWNER, SERVER, { listed: true, applications: true, questions: ['Why?'] });
		expect(t.audit.record).toHaveBeenCalledWith(
			expect.objectContaining({
				action: 'server_update',
				metadata: { changes: { applications: true, questions: ['Why?'] } }
			})
		);
		const [, event] = t.gateway.emitToServer.mock.calls[0];
		for (const key of ['listed', 'tags', 'list_blocked', 'applications', 'questions']) {
			expect(event.d).not.toHaveProperty(key);
			expect(memberView(t.club)).not.toHaveProperty(key);
		}
	});
});

describe('applications', () => {
	beforeEach(() => {
		t.club.applications = true;
		t.club.questions = ['Why?'];
	});

	it('are in the way of the list and of every invite', async () => {
		expect(await t.list.join(TEO, SERVER)).toEqual({
			server_id: SERVER,
			application_required: true,
			questions: ['Why?'],
			applied: false
		});
		const invite = t.invites.rows[0];
		for (const [kind, value] of [
			['open', null],
			['did', TEO]
		] as const) {
			Object.assign(invite, { target_kind: kind, target_value: value });
			const refused = await t.service.joinByInvite(TEO, 'tea').catch((err) => err);
			expect(refused.getStatus()).toBe(403);
			expect(refused.getResponse()).toMatchObject({
				message: expect.stringContaining('have to apply'),
				application_required: true,
				questions: ['Why?']
			});
		}
		await expect(t.service.letIn(t.club.id, TEO, {})).rejects.toMatchObject({ status: 403 });
		expect([t.isIn(TEO), invite.uses, t.club.member_count]).toEqual([0, 0, 1]);
		await t.service.addBot(t.club.id, 'did:syr:bot');
		expect(t.isIn('did:syr:bot')).toBe(1);
	});

	it('tell the reviewer who decided, but not whoever applied', async () => {
		const { id } = await waiting();
		await t.applying.answer(OWNER, SERVER, id, { action: 'accept' });
		expect([t.isIn(TEO), t.club.member_count]).toEqual([1, 2]);
		const last = (to: string) =>
			t.sent.filter((s) => s.to === to && s.op === WsOp.APPLICATION_UPDATE).at(-1)?.d;
		expect(last(OWNER)?.application).toMatchObject({ status: 'accepted', decided_by: OWNER });
		expect(last(TEO)?.application).toMatchObject({ status: 'accepted', decided_by: null });
		expect(last(TEO)?.server_name).toBe('Tea Club');
		expect(JSON.stringify(await t.applying.mine(TEO))).not.toContain(OWNER);
	});

	it('let one of two reviewers win', async () => {
		const { id } = await waiting();
		const results = await Promise.allSettled([
			t.applying.answer(OWNER, SERVER, id, { action: 'accept' }),
			t.applying.answer(WICK, SERVER, id, { action: 'accept' }),
			t.applying.answer(WICK, SERVER, id, { action: 'decline' })
		]);
		expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected', 'rejected']);
		expect(t.isIn(TEO)).toBeLessThanOrEqual(1);
		expect(t.audit.record).toHaveBeenCalledTimes(1);
	});

	it('can only be open once', async () => {
		const results = await Promise.allSettled([waiting(), waiting()]);
		expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
		await expect(waiting()).rejects.toMatchObject({ status: 409 });
	});

	it('want every question answered', async () => {
		const apply = (answers: string[]) => t.applying.apply(TEO, SERVER, { answers });
		await expect(apply([])).rejects.toMatchObject({ status: 400 });
		await expect(apply([''])).rejects.toMatchObject({ status: 400 });
		await expect(apply(['a', 'b'])).rejects.toMatchObject({ status: 400 });
	});

	it('wait for seven days after a no', async () => {
		const { id } = await waiting();
		await t.applying.answer(OWNER, SERVER, id, { action: 'decline', reason: 'Too much coffee' });
		const refused = await waiting().catch((err) => err.getResponse());
		const again = new Date(refused.apply_again_at).getTime();
		expect(Math.abs(again - Date.now() - APPLY_AGAIN_MS)).toBeLessThan(5000);
		t.apps.rows[0].decided_at = new Date(Date.now() - APPLY_AGAIN_MS - 1000);
		expect(await waiting()).toMatchObject({ status: 'open' });
	});

	it('can be withdrawn and sent again', async () => {
		const { id } = await waiting();
		await t.applying.withdraw(TEO, SERVER);
		await expect(t.applying.withdraw(TEO, SERVER)).rejects.toMatchObject({ status: 404 });
		await expect(
			t.applying.answer(OWNER, SERVER, id, { action: 'accept' })
		).rejects.toMatchObject({ status: 409 });
		expect(t.isIn(TEO)).toBe(0);
		expect(await waiting()).toMatchObject({ status: 'open' });
	});

	it('work with an invite that runs out later, and count it once they are in', async () => {
		t.club.listed = false;
		await expect(waiting()).rejects.toMatchObject({ status: 404 });
		await expect(waiting(TEO, 'wrong')).rejects.toMatchObject({ status: 400 });
		const { id } = await waiting(TEO, 'tea');
		const invite = t.invites.rows[0];
		expect(invite.uses).toBe(0);
		invite.expires_at = new Date(0);
		await t.applying.answer(OWNER, SERVER, id, { action: 'accept' });
		expect([t.isIn(TEO), invite.uses]).toEqual([1, 1]);
	});

	it('do not let in whoever got banned meanwhile, or anyone twice', async () => {
		const { id } = await waiting();
		const ban = await t.bans.create({ server_id: t.club.id, user_id: TEO, active: true });
		const accept = () => t.applying.answer(OWNER, SERVER, id, { action: 'accept' });
		await expect(accept()).rejects.toMatchObject({ status: 409 });
		expect(t.isIn(TEO)).toBe(0);
		ban.active = false;
		await t.service.letIn(t.club.id, TEO, { bot: true });
		t.apps.rows[0].status = 'open';
		await accept();
		expect([t.isIn(TEO), t.club.member_count]).toEqual([1, 2]);
	});

	it('end when they are switched off and the person just joins', async () => {
		await waiting();
		await waiting(WICK);
		t.club.applications = false;
		await t.list.join(TEO, SERVER);
		const { items } = await t.applying.list(OWNER, SERVER, { status: 'open' });
		expect(items.map((a) => a.user_id)).toEqual([WICK]);
		await t.applying.answer(OWNER, SERVER, items[0].id, { action: 'accept' });
		expect([t.isIn(TEO), t.isIn(WICK)]).toEqual([1, 1]);
		await expect(waiting('did:syr:new')).rejects.toMatchObject({ status: 409 });
	});

	it('belong to one server', async () => {
		const { id } = await waiting();
		await expect(
			t.applying.answer(OWNER, 'server:other', id, { action: 'accept' })
		).rejects.toMatchObject({ status: 404 });
		expect(stringToRecordId.encode(t.apps.rows[0].id)).toBe(id);
	});
});
