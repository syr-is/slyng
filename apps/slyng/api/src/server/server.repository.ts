import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { RecordId } from 'surrealdb';
import type { ApplicationStatus } from '@slyng/types';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';
import { retryOnConflict } from '../db/retry-on-conflict';

/**
 * Storage shapes for the server tables.
 *
 * These are the *row* shapes, deliberately distinct from the wire schemas in
 * `@slyng/types` (`ServerSchema` et al): rows carry `RecordId` links and `Date`
 * instants where the wire carries strings, plus internal columns the API never
 * serialises (soft-delete bookkeeping, the split allow/deny permission masks).
 *
 * Permission masks are `string`, not `bigint` — SurrealDB has no 64-bit-unsigned
 * type that survives the round trip, so they are stored as decimal strings and
 * parsed with `BigInt(...)` at the edges.
 *
 * Each extends `Record<string, unknown>` to satisfy `BaseRepository`'s
 * constraint. That leaves an index signature, so an undeclared column reads as
 * `unknown` rather than `any` — unsafe use still fails to compile.
 */

export interface ServerRow extends Record<string, unknown> {
	id: RecordId;
	name: string;
	// `null` (not absent) is how these are cleared — SurrealDB `merge` ignores
	// `undefined`, so the services write an explicit null to unset a field.
	description?: string | null;
	icon_url?: string | null;
	banner_url?: string | null;
	invite_background_url?: string | null;
	/** Owner DID — an identity string, not a record link. */
	owner_id: string;
	member_count: number;
	/** Whether installed bots may act for members. Only `false` stops them. */
	bots_for_members?: boolean;
	/** The sandbox bot it was made to try out. Nobody else's bot comes here. */
	sandbox_did?: string | null;
	/** On the site's public list. */
	listed?: boolean;
	tags?: string[];
	/** Taken off by an admin of the site, so the server can't put itself back. */
	list_blocked?: boolean;
	/** People have to apply, and answer these. */
	applications?: boolean;
	questions?: string[];
	created_at: Date;
	updated_at: Date;
}

/** The server as its members and bots get it. How it lets people in is for those who manage it. */
export function memberView(row: ServerRow): ServerRow {
	const { listed, tags, list_blocked, applications, questions, ...rest } = row;
	return rest as ServerRow;
}

export interface ServerMemberRow extends Record<string, unknown> {
	id: RecordId;
	server_id: RecordId;
	/** Member DID. */
	user_id: string;
	role_ids: RecordId[];
	nickname?: string | null;
	timeout_until?: Date | null;
	/** By a moderator, in the server's calls. */
	voice_muted?: boolean;
	voice_deafened?: boolean;
	joined_at: Date;
	created_at: Date;
	updated_at: Date;
}

export interface ServerRoleRow extends Record<string, unknown> {
	id: RecordId;
	server_id: RecordId;
	name: string;
	color?: string | null;
	/** Legacy single mask; superseded by the allow/deny pair but still read as a fallback. */
	permissions?: string;
	permissions_allow?: string;
	permissions_deny?: string;
	position: number;
	is_default?: boolean;
	deleted?: boolean;
	deleted_at?: Date | null;
	deleted_by?: string | null;
	created_at: Date;
	updated_at: Date;
}

export interface ServerInviteRow extends Record<string, unknown> {
	id: RecordId;
	server_id: RecordId;
	code: string;
	created_by: string;
	label?: string | null;
	max_uses?: number;
	uses: number;
	/** Absent/null means never expires. */
	expires_at?: Date | null;
	role_ids?: RecordId[];
	target_kind?: string;
	target_value?: string | null;
	created_at: Date;
	updated_at: Date;
}

export interface ServerBanRow extends Record<string, unknown> {
	id: RecordId;
	server_id: RecordId;
	user_id: string;
	reason?: string | null;
	/** Bans are soft: `false` means unbanned, with the history preserved. */
	active: boolean;
	banned_at: Date;
	banned_by: string;
	unbanned_at?: Date | null;
	unbanned_by?: string | null;
	created_at: Date;
	updated_at: Date;
}

/**
 * A running timeout, kept apart from the membership row so that leaving and
 * coming back with a new invite doesn't clear it.
 */
export interface ServerTimeoutRow extends Record<string, unknown> {
	id: RecordId;
	server_id: RecordId;
	user_id: string;
	until: Date;
	created_at: Date;
	updated_at: Date;
}

@Injectable()
export class ServerTimeoutRepository extends BaseRepository<ServerTimeoutRow> {
	protected tableName = 'server_timeout';
	constructor(db: DbService) {
		super(db);
	}
}

/** Who is muted or deafened in a server's calls. Kept like a timeout, for the same reason. */
export interface ServerVoiceLimitRow extends Record<string, unknown> {
	id: RecordId;
	server_id: RecordId;
	user_id: string;
	voice_muted: boolean;
	voice_deafened: boolean;
	updated_at: Date;
}

@Injectable()
export class ServerVoiceLimitRepository extends BaseRepository<ServerVoiceLimitRow> {
	protected tableName = 'server_voice_limit';
	constructor(db: DbService) {
		super(db);
	}
}

@Injectable()
export class ServerRepository extends BaseRepository<ServerRow> {
	protected tableName = 'server';
	constructor(db: DbService) {
		super(db);
	}

	/** One page of the public list, or of what admins took off it: most members first. */
	async findListed(
		blocked: boolean,
		page: { limit?: number; offset?: number; q?: string; tag?: string }
	): Promise<{ items: ServerRow[]; total: number }> {
		const clauses = [blocked ? 'list_blocked = true' : 'listed = true'];
		const q = page.q?.trim().toLowerCase().replace(/^#/, '');
		if (q) {
			clauses.push(`(string::lowercase(name ?? '') CONTAINS $q
				OR string::lowercase(description ?? '') CONTAINS $q
				OR array::join(tags ?? [], ' ') CONTAINS $q)`);
		}
		if (page.tag) clauses.push('(tags ?? []) CONTAINS $tag');
		const where = clauses.join(' AND ');
		const limit = Math.min(Math.max(1, page.limit ?? 24), 100);
		const [items, count] = await this.db.query<[ServerRow[], { total: number }[]]>(
			`SELECT * FROM server WHERE ${where}
				ORDER BY member_count DESC, name ASC, id ASC
				LIMIT ${limit} START ${Math.max(0, page.offset ?? 0)};
			 SELECT count() AS total FROM server WHERE ${where} GROUP ALL;`,
			{ q, tag: page.tag }
		);
		return { items: items ?? [], total: count?.[0]?.total ?? 0 };
	}
}

/** How someone gets in: added by someone who may, accepted, or by themselves. */
export type Admission =
	| { bot: true }
	| { application: RecordId; decision: Partial<ServerApplicationRow>; invite?: string | null }
	| { invite?: string | null };
/** Why not. */
export type Refusal = 'gone' | 'applications' | 'banned' | 'answered' | 'used_up';

@Injectable()
export class ServerMemberRepository extends BaseRepository<ServerMemberRow> {
	protected tableName = 'server_member';
	constructor(db: DbService) {
		super(db);
	}

	/**
	 * The only way into a server after it was made. All or nothing, so that whoever has to
	 * apply can't slip in while that is being switched on, and nobody is counted twice.
	 */
	async admit(
		row: Omit<ServerMemberRow, 'id'>,
		how: Admission
	): Promise<'in' | 'already' | Refusal> {
		const application = 'application' in how ? how.application : null;
		const run = async () => {
			const results = await this.db.queryRaw(
				`BEGIN TRANSACTION;
				 LET $server = (SELECT applications FROM $row.server_id);
				 IF array::len($server) = 0 { THROW 'refused:gone' };
				 IF $must_apply AND $server[0].applications = true { THROW 'refused:applications' };
				 IF array::len((SELECT VALUE id FROM server_ban WHERE server_id = $row.server_id
					AND user_id = $row.user_id AND active = true)) > 0 { THROW 'refused:banned' };
				 IF $application != NULL {
					LET $claimed = (UPDATE $application MERGE $decision WHERE status = 'open' RETURN AFTER);
					IF array::len($claimed) = 0 { THROW 'refused:answered' };
				 };
				 LET $there = (SELECT VALUE id FROM server_member WHERE server_id = $row.server_id
					AND user_id = $row.user_id);
				 IF array::len($there) = 0 {
					IF $invite != NULL {
						LET $used = (UPDATE server_invite SET uses = (uses ?? 0) + 1, updated_at = time::now()
							WHERE code = $invite AND ($application != NULL OR (max_uses ?? 0) = 0
								OR (uses ?? 0) < max_uses) RETURN AFTER);
						IF $application = NULL AND array::len($used) = 0 { THROW 'refused:used_up' };
					};
					CREATE server_member CONTENT $row RETURN NONE;
					UPDATE $row.server_id SET member_count = (member_count ?? 0) + 1 RETURN NONE;
				 };
				 IF $application = NULL {
					UPDATE server_application SET status = 'withdrawn', decided_at = time::now()
						WHERE server_id = $row.server_id AND user_id = $row.user_id AND status = 'open'
						RETURN NONE;
				 };
				 RETURN array::len($there);
				 COMMIT TRANSACTION;`,
				{
					row,
					must_apply: !application && !('bot' in how),
					application,
					decision: 'application' in how ? how.decision : {},
					invite: 'bot' in how ? null : (how.invite ?? null)
				}
			);
			const errors = results.flatMap((r) => (r.status === 'ERR' ? [String(r.result)] : []));
			if (errors.length) {
				const refused = errors.join(' ').match(/refused:(\w+)/)?.[1];
				if (refused) return refused as Refusal;
				throw new Error(errors.find((e) => !/not executed/i.test(e)) ?? errors[0]);
			}
			return results.some((r) => r.result === 0) ? ('in' as const) : ('already' as const);
		};
		try {
			return await retryOnConflict(run);
		} catch (err) {
			// Two at the same moment. The other one is in by now.
			if (/idx_member_unique/.test(String(err))) return retryOnConflict(run);
			throw err;
		}
	}

	/** Those of `people` who are in this server. */
	async membersAmong(serverId: RecordId, people: string[]): Promise<string[]> {
		if (!people.length) return [];
		const [dids] = await this.db.query<[string[]]>(
			`SELECT VALUE user_id FROM server_member WHERE server_id = $serverId AND user_id IN $people`,
			{ serverId, people }
		);
		return dids ?? [];
	}
}

@Injectable()
export class ServerRoleRepository extends BaseRepository<ServerRoleRow> {
	protected tableName = 'server_role';
	constructor(db: DbService) {
		super(db);
	}
}

@Injectable()
export class ServerInviteRepository extends BaseRepository<ServerInviteRow> {
	protected tableName = 'server_invite';
	constructor(db: DbService) {
		super(db);
	}
}

@Injectable()
export class ServerBanRepository extends BaseRepository<ServerBanRow> {
	protected tableName = 'server_ban';
	constructor(db: DbService) {
		super(db);
	}
}

export interface ServerApplicationRow extends Record<string, unknown> {
	id: RecordId;
	server_id: RecordId;
	user_id: string;
	answers: { question: string; answer: string }[];
	/** The invite it was made with, counted as used once they are in. */
	invite_code?: string | null;
	status: ApplicationStatus;
	decided_by?: string | null;
	decided_at?: Date | null;
	reason?: string | null;
	created_at: Date;
	updated_at: Date;
}

@Injectable()
export class ServerApplicationRepository extends BaseRepository<ServerApplicationRow> {
	protected tableName = 'server_application';
	constructor(db: DbService) {
		super(db);
	}

	findOpen(server_id: RecordId, user_id: string): Promise<ServerApplicationRow | null> {
		return this.findOne({ server_id, user_id, status: 'open' });
	}

	/** Newest first. */
	historyOf(server_id: RecordId, user_id: string): Promise<ServerApplicationRow[]> {
		return this.findMany({ server_id, user_id }, { sort: { field: 'created_at', order: 'desc' } });
	}

	/** Null if they sent another one at the same moment. `nth` is how many they sent before. */
	async add(
		row: Partial<ServerApplicationRow> & Pick<ServerApplicationRow, 'server_id' | 'user_id'>,
		nth: number
	): Promise<ServerApplicationRow | null> {
		const id = createHash('sha256')
			.update(JSON.stringify([String(row.server_id.id), row.user_id, nth]))
			.digest('hex')
			.slice(0, 32);
		try {
			return await this.createWithId(`server_application:${id}`, row);
		} catch (err) {
			if (/already exists|read or write conflict/i.test(String(err))) return null;
			throw err;
		}
	}

	/** Null if it isn't open any more. */
	async close(
		id: RecordId,
		decision: Partial<ServerApplicationRow>
	): Promise<ServerApplicationRow | null> {
		const [rows] = await retryOnConflict(() =>
			this.db.query<[ServerApplicationRow[]]>(
				`UPDATE $id MERGE $decision WHERE status = 'open' RETURN AFTER`,
				{ id, decision }
			)
		);
		return rows?.[0] ?? null;
	}
}
