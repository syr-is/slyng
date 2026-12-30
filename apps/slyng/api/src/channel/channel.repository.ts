import { Injectable } from '@nestjs/common';
import type { RecordId } from 'surrealdb';
import type { ChannelType } from '@slyng/types';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';

/**
 * Storage shapes for the channel tables. See `server.repository.ts` for why
 * these are separate from the `@slyng/types` wire schemas.
 *
 * DM channels live in this same table with `type: 'direct'` and no `server_id`,
 * which is why that link is optional — code branching on channel kind must check
 * `type` rather than assume a server scope.
 */

/**
 * Reuses the canonical `ChannelType` from `@slyng/types` rather than declaring a
 * local union — one source of truth, so adding a kind in the Rust schema
 * propagates here instead of silently diverging.
 */
export type ChannelRowType = ChannelType;

export interface ChannelRow extends Record<string, unknown> {
	id: RecordId;
	/** Absent for DM channels (`type: 'direct'`). */
	server_id?: RecordId;
	name?: string;
	/** Groups only. */
	icon_url?: string | null;
	type: ChannelRowType;
	topic?: string | null;
	position?: number;
	/** Seconds each person waits between messages; absent or 0 is off. */
	slow_mode_seconds?: number;
	category_id?: RecordId | null;
	/** Drives DM list ordering; absent until the first message lands. */
	last_message_at?: Date | null;
	/** Direct messages only. Never goes back to false. */
	encrypted?: boolean;
	/** Threads only: the channel it belongs to, whose permissions it follows. */
	parent_id?: RecordId;
	/** The message it was started from. */
	root_message_id?: RecordId;
	/** Archived from this moment on. */
	active_until?: Date;
	/** Read along with the row by `findByIds`, not stored. */
	parent_category?: RecordId | null;
	parent_deleted?: boolean;
	deleted?: boolean;
	deleted_at?: Date | null;
	deleted_by?: string | null;
	created_by?: string;
	created_at: Date;
	updated_at: Date;
}

export interface ChannelParticipantRow extends Record<string, unknown> {
	id: RecordId;
	channel_id: RecordId;
	/** Participant DID. */
	user_id: string;
	/** `owner` for whoever runs a group; `member` otherwise. */
	role?: string;
	joined_at: Date;
	created_at: Date;
	updated_at: Date;
}

export interface ChannelCategoryRow extends Record<string, unknown> {
	id: RecordId;
	server_id: RecordId;
	name: string;
	position: number;
	created_at: Date;
	updated_at: Date;
}

export interface ChannelReadStateRow extends Record<string, unknown> {
	id: RecordId;
	/** Reader DID. */
	user_id: string;
	channel_id: RecordId;
	last_read_message_id?: RecordId;
	/** Persistent mention badge, restored on READY. */
	mention_count?: number;
	created_at: Date;
	updated_at: Date;
}

@Injectable()
export class ChannelRepository extends BaseRepository<ChannelRow> {
	protected tableName = 'channel';
	constructor(db: DbService) { super(db); }

	/**
	 * Live (non-soft-deleted) channels for a server in sidebar order. Threads
	 * are not in the sidebar's list, and carry their parent's permissions, so
	 * they are left out: see `findThreadsOf`.
	 *
	 * `deleted = NONE OR deleted = false` rather than `deleted = false`: the
	 * column is absent on rows created before soft-delete existed, and a bare
	 * equality check would silently drop them.
	 */
	async findLiveByServer(serverRef: RecordId): Promise<ChannelRow[]> {
		const result = await this.db.query<[ChannelRow[]]>(
			`SELECT * FROM ${this.tableName}
			  WHERE server_id = $ref AND type != 'thread' AND (deleted = NONE OR deleted = false)
			  ORDER BY position ASC`,
			{ ref: serverRef }
		);
		return result[0] ?? [];
	}

	/** With what a thread's permissions depend on: its parent. */
	async findByIds(ids: (RecordId | string)[]): Promise<ChannelRow[]> {
		if (!ids.length) return [];
		const [rows] = await this.db.query<[ChannelRow[]]>(
			`SELECT *, parent_id.category_id AS parent_category, parent_id.deleted AS parent_deleted
			 FROM channel WHERE id IN $ids`,
			{ ids: ids.map((id) => this.toRecordId(id)) }
		);
		return rows ?? [];
	}

	/**
	 * The channel and category whose overrides apply here: its own, or the
	 * parent's for a thread.
	 */
	async findPermissionScope(
		channelRef: RecordId
	): Promise<{ channel: RecordId; category: RecordId | null }> {
		const [row] = await this.findByIds([channelRef]);
		if (row?.parent_id) return { channel: row.parent_id, category: row.parent_category ?? null };
		return { channel: channelRef, category: row?.category_id ?? null };
	}

	/** The live threads of these channels. */
	async findThreadsOf(parents: RecordId[]): Promise<ChannelRow[]> {
		if (!parents.length) return [];
		const [rows] = await this.db.query<[ChannelRow[]]>(
			`SELECT * FROM channel WHERE parent_id IN $parents AND deleted != true`,
			{ parents }
		);
		return rows ?? [];
	}

	async findThreadsPage(
		parent: RecordId,
		archived: boolean,
		{ limit = 25, offset = 0 }: { limit?: number; offset?: number }
	): Promise<{ items: ChannelRow[]; total: number }> {
		const where = `parent_id = $parent AND deleted != true
			AND active_until ${archived ? '<=' : '>'} $now`;
		const [items, count] = await this.db.query<[ChannelRow[], { total: number }[]]>(
			`SELECT * FROM channel WHERE ${where} ORDER BY active_until DESC LIMIT $limit START $offset;
			 SELECT count() AS total FROM channel WHERE ${where} GROUP ALL;`,
			{ parent, now: new Date(), limit: Math.min(limit, 100), offset }
		);
		return { items: items ?? [], total: count?.[0]?.total ?? 0 };
	}

	/** The threads started from any of these messages. */
	async findThreadsFrom(messages: RecordId[]): Promise<ChannelRow[]> {
		if (!messages.length) return [];
		const [rows] = await this.db.query<[ChannelRow[]]>(
			`SELECT * FROM channel WHERE root_message_id IN $messages AND deleted != true`,
			{ messages }
		);
		return rows ?? [];
	}
}

@Injectable()
export class ChannelParticipantRepository extends BaseRepository<ChannelParticipantRow> {
	protected tableName = 'channel_participant';
	constructor(db: DbService) { super(db); }
}

@Injectable()
export class ChannelCategoryRepository extends BaseRepository<ChannelCategoryRow> {
	protected tableName = 'channel_category';
	constructor(db: DbService) { super(db); }

	/** A server's categories in sidebar order. */
	async findByServerOrdered(serverRef: RecordId): Promise<ChannelCategoryRow[]> {
		const result = await this.db.query<[ChannelCategoryRow[]]>(
			`SELECT * FROM ${this.tableName} WHERE server_id = $ref ORDER BY position ASC`,
			{ ref: serverRef }
		);
		return result[0] ?? [];
	}
}

@Injectable()
export class ChannelReadStateRepository extends BaseRepository<ChannelReadStateRow> {
	protected tableName = 'channel_read_state';
	constructor(db: DbService) { super(db); }
}

export interface ThreadFollowRow extends Record<string, unknown> {
	id: RecordId;
	thread_id: RecordId;
	user_id: string;
	last_read_at: Date;
}

@Injectable()
export class ThreadFollowRepository extends BaseRepository<ThreadFollowRow> {
	protected tableName = 'thread_follow';
	constructor(db: DbService) {
		super(db);
	}

	/** Follow, or with `readAt` also mark as read up to then. */
	async follow(thread_id: RecordId, user_id: string, readAt?: Date): Promise<void> {
		await this.db.query(
			`UPSERT thread_follow SET thread_id = $thread_id, user_id = $user_id,
				last_read_at = $readAt ?? last_read_at ?? $never
			 WHERE thread_id = $thread_id AND user_id = $user_id`,
			{ thread_id, user_id, readAt, never: new Date(0) }
		);
	}
}
