import { Injectable } from '@nestjs/common';
import { stringToRecordId } from '@slyng/types';
import { BoundExcluded, RecordId, RecordIdRange } from 'surrealdb';
import type {
	Attachment,
	ComponentRow,
	ContentKind,
	Embed,
	Encrypted,
	MessageInteraction,
	MessageOrder,
	PollOption
} from '@slyng/types';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';
import { retryOnConflict } from '../db/retry-on-conflict';
import type { Stretch } from './message-search';

/**
 * Storage shapes for the message tables. See `server.repository.ts` for why
 * these are separate from the `@slyng/types` wire schemas.
 */

export interface MessageRow extends Record<string, unknown> {
	id: RecordId;
	channel_id: RecordId;
	/** Author DID. */
	sender_id: string;
	sender_instance_url?: string;
	/** Empty when `encrypted` is set. */
	content: string;
	encrypted?: Encrypted;
	attachments?: Attachment[];
	embeds?: Embed[];
	/** Buttons and menus. Only bots can send them. */
	components?: ComponentRow[];
	/** The command or button it answers. Only the server sets this. */
	interaction?: MessageInteraction;
	/**
	 * Validated mention set resolved at write time — recipient DIDs plus the
	 * literal `'everyone'`. Drives the inbox and `mentions:` search, so it is
	 * already permission-filtered and must not be recomputed from content.
	 */
	mentions?: string[];
	/** What's in it, for searching. Absent until noted on messages from before 1.4. */
	kinds?: ContentKind[];
	/** A bot or a webhook wrote it. Stored, as it outlives the bot. Absent like `kinds`. */
	from_bot?: boolean;
	/** The bot that did this for the sender, with a grant. */
	via_bot?: string;
	/** The `signed_action` behind it. */
	action_id?: string;
	pinned?: boolean;
	pinned_at?: Date;
	pinned_by?: string;
	reply_to?: RecordId[];
	poll?: PollRow;
	/** Soft delete — the row is retained and masked for unprivileged readers. */
	deleted?: boolean;
	deleted_at?: Date | null;
	deleted_by?: string | null;
	edited_at?: Date | null;
	created_at: Date;
	updated_at: Date;
}

export interface PollRow {
	question: string;
	options: PollOption[];
	multiple: boolean;
	anonymous: boolean;
	ends_at: Date;
}

/** One person's choice in one poll. */
export interface PollVoteRow extends Record<string, unknown> {
	id: RecordId;
	message_id: RecordId;
	user_id: string;
	options: string[];
	created_at: Date;
	updated_at: Date;
}

export interface MessageReactionRow extends Record<string, unknown> {
	id: RecordId;
	message_id: RecordId;
	/** Absent on rows written before v1.1. */
	channel_id?: RecordId;
	/** Reactor DID. */
	user_id: string;
	value: string;
	kind?: string;
	image_url?: string | null;
	created_at: Date;
	updated_at: Date;
}

export interface PinnedMessageRow extends Record<string, unknown> {
	id: RecordId;
	channel_id: RecordId;
	message_id: RecordId;
	pinned_at: Date;
	pinned_by: string;
	created_at: Date;
	updated_at: Date;
}

/** What a search asks of a message. Which channels it may look in is the caller's job. */
export interface MessageSearchFilters {
	q?: string;
	senders?: string[];
	mentions?: string[];
	/** Any of these. */
	has?: ContentKind[];
	author?: 'people' | 'bots';
	pinned?: boolean;
}

/** Trash-view predicates. Matched against soft-delete columns, not `created_at`. */
export interface TrashedMessageFilters {
	q?: string;
	before?: Date;
	sender_id?: string;
	deleted_by?: string;
	since?: Date;
	until?: Date;
}

/** Aggregate totals for the moderation-view header. */
export interface SenderMessageStats {
	total: number;
	first_at: Date | null;
	last_at: Date | null;
	per_channel: { channel_id: RecordId; count: number }[];
}

@Injectable()
export class MessageRepository extends BaseRepository<MessageRow> {
	protected tableName = 'message';
	constructor(db: DbService) {
		super(db);
	}

	/**
	 * Channel-message page query with an optional `created_at < $before`
	 * cutoff baked into the WHERE clause. The infinite-scroll-up
	 * pagination needs the cutoff to apply to the SELECT itself, not
	 * to a post-fetch JS filter — otherwise the DB always returns the
	 * latest N messages and the in-memory filter trims them all
	 * because the caller's `before` is the oldest of those N.
	 */
	async findByChannelBefore(
		channelRef: RecordId,
		options: { before?: Date; after?: Date; limit?: number; includeDeleted?: boolean } = {}
	): Promise<MessageRow[]> {
		const limit = options.limit ?? 50;
		const bindings: Record<string, unknown> = { channel_id: channelRef };
		const clauses: string[] = ['channel_id = $channel_id'];
		if (options.before) {
			bindings.before = options.before;
			clauses.push('created_at < $before');
		}
		if (options.after) {
			bindings.after = options.after;
			clauses.push('created_at > $after');
		}
		// Left out here rather than afterwards, or a page comes up short and looks like the last.
		if (!options.includeDeleted) clauses.push('deleted != true');
		// Reading forwards takes the oldest of what follows, still newest first.
		const forwards = options.after && !options.before;
		const sql = `SELECT * FROM ${this.tableName} WHERE ${clauses.join(
			' AND '
		)} ORDER BY created_at ${forwards ? 'ASC' : 'DESC'} LIMIT ${limit}`;
		const [rows = []] = await this.db.query<[MessageRow[]]>(sql, bindings);
		return forwards ? rows.reverse() : rows;
	}

	/**
	 * Matches in one stretch of time, for each channel by itself: that way the
	 * index on channel and time leads straight to them. SurrealDB's own text
	 * index is no help. It can't be written to by two people at once, and it
	 * misses messages after a restart while it's being built.
	 *
	 * An OR, or a function around a field, would make it read the whole table.
	 * So the text is compared with a method, and each OR waits outside.
	 *
	 * Messages without `kinds` come back whatever is in them, for the caller to
	 * look at: they were written before 1.4 and `MessageMarksService` hasn't got
	 * to them yet. Deleted ones never do, whoever asks.
	 */
	async searchStretch(
		channels: RecordId[],
		filters: MessageSearchFilters,
		{ after, end, limit }: Stretch,
		order: MessageOrder
	): Promise<MessageRow[][]> {
		if (!channels.length) return [];
		const forwards = order === 'oldest';
		const bindings: Record<string, unknown> = { at: after.at, end };
		const where = [
			forwards
				? 'created_at >= $at AND created_at < $end'
				: 'created_at <= $at AND created_at > $end',
			'deleted != true',
			'encrypted = NONE'
		];
		const outside = ['true'];
		if (after.id) {
			bindings.id = this.toRecordId(after.id);
			outside.push(forwards ? '(created_at > $at OR id > $id)' : '(created_at < $at OR id < $id)');
		}
		if (filters.q) {
			bindings.q = filters.q.toLowerCase();
			where.push('content.lowercase() CONTAINS $q');
		}
		if (filters.senders?.length) {
			bindings.senders = filters.senders;
			where.push('sender_id IN $senders');
		}
		if (filters.mentions?.length) {
			bindings.mentions = filters.mentions;
			where.push('mentions CONTAINSANY $mentions');
		}
		if (filters.pinned) where.push('pinned = true');
		if (filters.has?.length) {
			bindings.has = filters.has;
			outside.push('(kinds = NONE OR kinds CONTAINSANY $has)');
		}
		if (filters.author === 'people') where.push('from_bot != true');
		if (filters.author === 'bots') outside.push('(from_bot = NONE OR from_bot = true)');
		const direction = forwards ? 'ASC' : 'DESC';
		return this.db.query<MessageRow[][]>(
			channels
				.map((channel, i) => {
					bindings[`channel${i}`] = channel;
					return `SELECT * FROM
						(SELECT * FROM message WHERE channel_id = $channel${i} AND ${where.join(' AND ')})
						WHERE ${outside.join(' AND ')}
						ORDER BY created_at ${direction}, id ${direction} LIMIT ${limit};`;
				})
				.join('\n'),
			bindings
		);
	}

	/** Messages from before 1.4 whose `kinds` nobody has noted, by id. */
	async findUnmarked(after: RecordId | undefined, limit: number): Promise<MessageRow[]> {
		const [rows] = await this.db.query<[MessageRow[]]>(
			`SELECT * FROM ${after ? '$rest' : 'message'} WHERE kinds = NONE LIMIT ${limit}`,
			after ? { rest: new RecordIdRange('message', new BoundExcluded(after.id), undefined) } : {}
		);
		return rows ?? [];
	}

	/** Leaves alone what was edited, and so marked, in the meantime. */
	async mark(marks: Pick<MessageRow, 'id' | 'kinds' | 'from_bot'>[]): Promise<void> {
		await this.db.query(
			marks
				.map(
					(_, i) =>
						`UPDATE $marks[${i}].id SET kinds = $marks[${i}].kinds, from_bot = from_bot ?? $marks[${i}].from_bot
						 WHERE kinds = NONE RETURN NONE;`
				)
				.join('\n'),
			{ marks }
		);
	}

	/**
	 * All messages by one sender across `channelRefs`, newest first —
	 * soft-deleted rows included, because the moderation view masks them at
	 * render time rather than hiding them.
	 *
	 * Returns the whole matching set; the caller slices its own page. A
	 * separate `count() GROUP ALL` returned wrong totals on some SurrealDB
	 * versions, and the moderation-view scale doesn't justify a second query.
	 */
	async findBySenderInChannels(
		channelRefs: RecordId[],
		senderId: string,
		filters: { before?: Date; q?: string } = {}
	): Promise<MessageRow[]> {
		if (!channelRefs.length) return [];
		const bindings: Record<string, unknown> = { sender: senderId, channels: channelRefs };
		const where = ['sender_id = $sender', 'channel_id IN $channels'];
		if (filters.before) {
			bindings.before = filters.before;
			where.push('created_at < $before');
		}
		if (filters.q?.trim()) {
			bindings.q = filters.q.trim().toLowerCase();
			where.push(`string::lowercase(content ?? '') CONTAINS $q`);
		}
		const result = await this.db.query<[MessageRow[]]>(
			`SELECT * FROM ${this.tableName} WHERE ${where.join(' AND ')} ORDER BY created_at DESC`,
			bindings
		);
		return result[0] ?? [];
	}

	/**
	 * Soft-deleted messages across `channelRefs`, most recently deleted first.
	 * Ordered and filtered on `deleted_at`, not `created_at` — the trash view is
	 * chronological by removal.
	 *
	 * `sender_id` / `deleted_by` are substring matches (the trash table offers
	 * free-text filters), unlike the exact match in `findBySenderInChannels`.
	 */
	async findTrashedInChannels(
		channelRefs: RecordId[],
		filters: TrashedMessageFilters = {}
	): Promise<MessageRow[]> {
		if (!channelRefs.length) return [];
		const bindings: Record<string, unknown> = { channels: channelRefs };
		const where = ['channel_id IN $channels', 'deleted = true'];
		if (filters.before) {
			bindings.before = filters.before;
			where.push('deleted_at < $before');
		}
		if (filters.q?.trim()) {
			bindings.q = filters.q.trim().toLowerCase();
			where.push(`string::lowercase(content ?? '') CONTAINS $q`);
		}
		if (filters.sender_id?.trim()) {
			bindings.sender = filters.sender_id.trim().toLowerCase();
			where.push(`string::lowercase(sender_id ?? '') CONTAINS $sender`);
		}
		if (filters.deleted_by?.trim()) {
			bindings.deleter = filters.deleted_by.trim().toLowerCase();
			where.push(`string::lowercase(deleted_by ?? '') CONTAINS $deleter`);
		}
		if (filters.since) {
			bindings.since = filters.since;
			where.push('deleted_at >= $since');
		}
		if (filters.until) {
			bindings.until = filters.until;
			where.push('deleted_at <= $until');
		}
		const result = await this.db.query<[MessageRow[]]>(
			`SELECT * FROM ${this.tableName} WHERE ${where.join(' AND ')} ORDER BY deleted_at DESC`,
			bindings
		);
		return result[0] ?? [];
	}

	/** How many messages each channel holds, not counting deleted ones. */
	async countByChannel(channels: RecordId[]): Promise<Map<string, number>> {
		if (!channels.length) return new Map();
		const [rows] = await this.db.query<[{ channel_id: RecordId; total: number }[]]>(
			`SELECT channel_id, count() AS total FROM message
			 WHERE channel_id IN $channels AND deleted != true GROUP BY channel_id`,
			{ channels }
		);
		return new Map(rows.map((r) => [stringToRecordId.encode(r.channel_id), r.total]));
	}

	/** Count + first/last timestamps for one sender, overall and per channel. */
	async statsForSenderInChannels(
		channelRefs: RecordId[],
		senderId: string
	): Promise<SenderMessageStats> {
		if (!channelRefs.length) return { total: 0, first_at: null, last_at: null, per_channel: [] };
		const bindings = { sender: senderId, channels: channelRefs };
		type AggRow = { total?: number; first_at?: Date; last_at?: Date };
		type PerChannelRow = { channel_id: RecordId; count: number };
		const [aggResult, perChannelResult] = await Promise.all([
			this.db.query<[AggRow[]]>(
				`SELECT count() AS total, math::min(created_at) AS first_at, math::max(created_at) AS last_at
				   FROM ${this.tableName}
				  WHERE sender_id = $sender AND channel_id IN $channels GROUP ALL`,
				bindings
			),
			this.db.query<[PerChannelRow[]]>(
				`SELECT channel_id, count() AS count
				   FROM ${this.tableName}
				  WHERE sender_id = $sender AND channel_id IN $channels GROUP BY channel_id`,
				bindings
			)
		]);
		const agg = aggResult[0]?.[0] ?? {};
		return {
			total: agg.total ?? 0,
			first_at: agg.first_at ?? null,
			last_at: agg.last_at ?? null,
			per_channel: perChannelResult[0] ?? []
		};
	}

	/**
	 * Soft-delete one sender's messages in a channel newer than `cutoff` and
	 * return the updated rows, so the caller can broadcast per-message events.
	 *
	 * `UPDATE ... RETURN AFTER`, never `DELETE FROM` (AI.md rule 4): the rows
	 * stay and carry who removed them and when.
	 */
	async softDeleteBySenderSince(
		channelRef: RecordId,
		senderId: string,
		cutoff: Date,
		actorId: string,
		now: Date
	): Promise<MessageRow[]> {
		const result = await this.db.query<[MessageRow[]]>(
			`UPDATE ${this.tableName}
			    SET deleted = true, deleted_at = $now, deleted_by = $actor, updated_at = $now
			  WHERE channel_id = $ch AND sender_id = $uid AND created_at > $cutoff
			    AND (deleted = NONE OR deleted = false)
			 RETURN AFTER`,
			{ ch: channelRef, uid: senderId, cutoff, actor: actorId, now }
		);
		return result[0] ?? [];
	}

	/** Empties channels: the rows stay, without what was in them. */
	async clearChannels(
		channels: RecordId[],
		by: string
	): Promise<{ id: RecordId; channel_id: RecordId }[]> {
		const [rows] = await this.db.query<[{ id: RecordId; channel_id: RecordId }[]]>(
			`UPDATE ${this.tableName} SET content = '', encrypted = NONE, attachments = [], embeds = [],
				components = NONE, mentions = [], poll = NONE, kinds = [], deleted = true,
				deleted_at = deleted_at ?? time::now(), deleted_by = deleted_by ?? $by,
				updated_at = time::now()
			 WHERE channel_id IN $channels RETURN id, channel_id;
			 DELETE pinned_message WHERE channel_id IN $channels;`,
			{ channels, by }
		);
		return rows ?? [];
	}

	/**
	 * Messages in `channelRefs` that mention `did` (directly or via
	 * `@everyone`), newest first, excluding the reader's own. Bounded by
	 * `limit` in SQL — the inbox never needs the full history.
	 */
	async findMentioning(channelRefs: RecordId[], did: string, limit = 500): Promise<MessageRow[]> {
		if (!channelRefs.length) return [];
		const result = await this.db.query<[MessageRow[]]>(
			`SELECT * FROM ${this.tableName}
			  WHERE channel_id IN $channels
			    AND (deleted = NONE OR deleted = false)
			    AND sender_id != $self
			    AND (mentions CONTAINS $self OR mentions CONTAINS $everyone)
			  ORDER BY created_at DESC LIMIT ${Math.max(1, Math.floor(limit))}`,
			{ channels: channelRefs, self: did, everyone: 'everyone' }
		);
		return result[0] ?? [];
	}
}

@Injectable()
export class PollVoteRepository extends BaseRepository<PollVoteRow> {
	protected tableName = 'poll_vote';
	constructor(db: DbService) {
		super(db);
	}

	async findForMessages(messageRefs: RecordId[]): Promise<PollVoteRow[]> {
		if (!messageRefs.length) return [];
		const result = await this.db.query<[PollVoteRow[]]>(
			`SELECT * FROM ${this.tableName} WHERE message_id IN $refs`,
			{ refs: messageRefs }
		);
		return result[0] ?? [];
	}

	/**
	 * Replace someone's vote in one statement. The id comes from the poll and
	 * the person, so voting twice at once can't count twice. A vote from before
	 * the person got a new ID has another one.
	 */
	async put(id: RecordId, row: Omit<PollVoteRow, 'id'>): Promise<void> {
		await retryOnConflict(() =>
			this.db.query(
				`BEGIN TRANSACTION;
			 DELETE poll_vote WHERE message_id = $row.message_id AND user_id = $row.user_id AND id != $id;
			 UPSERT $id CONTENT $row RETURN NONE;
			 COMMIT TRANSACTION;`,
				{ id, row }
			)
		);
	}

	async takeBack(message_id: RecordId, user_id: string): Promise<void> {
		await this.db.query(`DELETE poll_vote WHERE message_id = $message_id AND user_id = $user_id`, {
			message_id,
			user_id
		});
	}

	async findVoters(
		messageRef: RecordId,
		option: string,
		limit: number,
		offset: number
	): Promise<{ items: PollVoteRow[]; total: number }> {
		const [items, count] = await this.db.query<[PollVoteRow[], { total: number }[]]>(
			`SELECT * FROM ${this.tableName} WHERE message_id = $ref AND options CONTAINS $option
				ORDER BY created_at ASC LIMIT $limit START $offset;
			SELECT count() AS total FROM ${this.tableName}
				WHERE message_id = $ref AND options CONTAINS $option GROUP ALL;`,
			{ ref: messageRef, option, limit, offset }
		);
		return { items: items ?? [], total: count?.[0]?.total ?? 0 };
	}
}

@Injectable()
export class MessageReactionRepository extends BaseRepository<MessageReactionRow> {
	protected tableName = 'message_reaction';
	constructor(db: DbService) {
		super(db);
	}

	/** Reactions on a page of messages, oldest first, so pills keep their order. */
	async findForMessages(messageRefs: RecordId[]): Promise<MessageReactionRow[]> {
		if (!messageRefs.length) return [];
		const result = await this.db.query<[MessageReactionRow[]]>(
			`SELECT * FROM ${this.tableName} WHERE message_id IN $refs ORDER BY created_at ASC`,
			{ refs: messageRefs }
		);
		return result[0] ?? [];
	}
}

@Injectable()
export class PinnedMessageRepository extends BaseRepository<PinnedMessageRow> {
	protected tableName = 'pinned_message';
	constructor(db: DbService) {
		super(db);
	}
}
