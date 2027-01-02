import { Injectable } from '@nestjs/common';
import { RecordId } from 'surrealdb';
import { extractDid, extractLocalId, LIKE } from '@slyng/types';
import type {
	MediaDisplayMode,
	MediaSize,
	PostContentType,
	PostStatus,
	PostType,
	PostVisibility
} from '@slyng/types';
import { BaseRepository } from '../db/base.repository';
import { CompositeIdRepository } from '../db/composite.repository';
import { DbService } from '../db/db.service';

/**
 * Owned blog/media posts, keyed on a composite RecordId
 * (`post:{ created_by: <did>, id: <ulid> }`). Ownership lives in the key, so —
 * unlike syr — there is no separate `author_id`; every query filters the
 * indexed `id.created_by` subfield. Row shape mirrors syr's `Post`
 * (apps/syr/app/src/lib/repositories/post.repository.ts).
 */
export interface PostRow extends Record<string, unknown> {
	id: RecordId;
	type: PostType;
	content_type?: PostContentType;
	title?: string;
	description?: string;
	content?: string;
	media_urls?: string[];
	/** Of those in `media_urls`. Not signed. */
	media_sizes?: MediaSize[];
	display_mode?: MediaDisplayMode;
	visibility: PostVisibility;
	status: PostStatus;
	content_signature?: string;
	signed_payload_json?: string;
	signing_device_public_key?: string;
	/** Hashtags in it, for finding it by them. Not signed. */
	tags?: string[];
	/** By an admin of the site. Only the author still sees it. */
	hidden?: boolean;
	created_at: Date;
	updated_at: Date;
}

/** What anyone may see. Feeds, hashtags and the public address never go past this. */
const VISIBLE = `visibility = 'public' AND status = 'completed' AND hidden != true`;

export function isVisible(row: Pick<PostRow, 'visibility' | 'status' | 'hidden'>): boolean {
	return row.visibility === 'public' && row.status === 'completed' && !row.hidden;
}

/** The last post of a page. What comes after it stays the same while newer ones arrive. */
export interface PostCursor {
	at: Date;
	id: string;
}

export interface CountedPost {
	row: PostRow;
	comments: number;
	reactions: number;
	/** By whoever asked. */
	liked: boolean;
}

@Injectable()
export class PostRepository extends CompositeIdRepository<PostRow> {
	protected tableName = 'post';
	constructor(db: DbService) {
		super(db);
	}

	/** Every post the owner has (any status/visibility), newest first. */
	async findAllByOwner(
		did: string,
		options: { limit?: number; offset?: number; search?: string } = {}
	): Promise<{ data: PostRow[]; total: number }> {
		const [data, total] = await Promise.all([
			this.findByOwnerDid(did, {
				sort: { field: 'created_at', order: 'desc' },
				limit: options.limit,
				offset: options.offset
			}),
			this.countByOwnerDid(did)
		]);
		// Cheap in-memory search (title/description) — the owner's own post set
		// is small; a DB CONTAINS filter arrives with the P7 library work.
		if (options.search?.trim()) {
			const q = options.search.trim().toLowerCase();
			const filtered = data.filter(
				(p) =>
					(p.title ?? '').toLowerCase().includes(q) ||
					(p.description ?? '').toLowerCase().includes(q)
			);
			return { data: filtered, total: filtered.length };
		}
		return { data, total };
	}

	/**
	 * Public posts for a DID — the federation read surface. Only
	 * `visibility = 'public' AND status = 'completed'` are ever exposed; drafts,
	 * unlisted, private and hidden posts stay out. Port of syr's `findPublicByDid`.
	 */
	async findPublicByDid(
		did: string,
		options: { limit?: number; offset?: number } = {}
	): Promise<{ data: PostRow[]; total: number }> {
		const where = `FROM post WITH INDEX idx_post_created_by WHERE id.created_by = $did AND ${VISIBLE}`;
		const limit = Math.max(0, Math.floor(options.limit ?? 100));
		const [data, counted] = await this.db.query<[PostRow[], { total: number }[]]>(
			`SELECT * ${where} ORDER BY created_at DESC
				LIMIT ${limit} START ${Math.max(0, Math.floor(options.offset ?? 0))};
			 SELECT count() AS total ${where} GROUP ALL;`,
			{ did }
		);
		return { data: data ?? [], total: counted?.[0]?.total ?? 0 };
	}

	/**
	 * Visible posts of everyone here, newest first: of some people, with a
	 * hashtag, or all. Comments and reactions are counted for the page only, and
	 * without those of `silent` people.
	 */
	async findVisible(options: {
		authors?: string[];
		tag?: string;
		without?: string[];
		silent?: string[];
		me?: string;
		after?: PostCursor | null;
		limit: number;
	}): Promise<CountedPost[]> {
		const { authors, tag, after } = options;
		// Left to itself the database takes the index of `status`, which is nearly every post.
		const index = authors ? 'idx_post_created_by' : tag ? 'idx_post_tags' : 'idx_post_created';
		const where = [
			VISIBLE,
			authors && 'id.created_by IN $authors',
			tag && 'tags CONTAINSANY [$tag]',
			options.without?.length && 'id.created_by NOT IN $without',
			after && 'created_at <= $at'
		].filter(Boolean);
		const limit = Math.max(1, Math.floor(options.limit));
		// Sorted in a query around it: next to a range of `created_at`, the database takes the
		// first ones of the index, which are the oldest, and only sorts those. An OR next to the
		// rest would keep it from using an index.
		const find = async (since?: Date) => {
			const all = since ? [...where, 'created_at > $since'] : where;
			const [rows] = await this.db.query<[PostRow[]]>(
				`SELECT * FROM (
					SELECT *, id.id AS local FROM post WITH INDEX ${index} WHERE ${all.join(' AND ')}
				) ${after ? 'WHERE created_at < $at OR local < $id' : ''}
				ORDER BY created_at DESC, local DESC LIMIT ${limit}`,
				{ authors, tag, without: options.without, at: after?.at, id: after?.id, since }
			);
			return rows ?? [];
		};
		let rows: PostRow[] = [];
		if (!authors && !tag) {
			// Look no further back than needed.
			const from = after?.at.getTime() ?? Date.now();
			for (const days of [7, 60, 500]) {
				rows = await find(new Date(from - days * 24 * 60 * 60 * 1000));
				if (rows.length === limit) break;
			}
		}
		if (rows.length < limit) rows = await find();
		return this.counted(rows, options.silent, options.me);
	}

	/** How many comments and reactions each has, in the same order. */
	async counted(rows: PostRow[], silent: string[] = [], me = ''): Promise<CountedPost[]> {
		if (!rows.length) return [];
		const of = (i: number) => `_did = $did${i} AND`;
		const queries = rows.flatMap((_, i) => [
			`SELECT count() AS n FROM comment WHERE post${of(i)} post_id = $id${i}
				AND visibility = 'public' AND status = 'completed'
				AND id.created_by NOT IN $silent GROUP ALL;`,
			`SELECT count() AS n FROM reaction WHERE parent_type = 'post' AND parent${of(i)}
				parent_id = $id${i} AND id.created_by NOT IN $silent GROUP ALL;`,
			`SELECT count() AS n FROM reaction WHERE parent_type = 'post' AND parent${of(i)}
				parent_id = $id${i} AND id.created_by = $me AND value = $like GROUP ALL;`
		]);
		const ids = rows.flatMap((row, i) => [
			[`did${i}`, extractDid(row.id)],
			[`id${i}`, extractLocalId(row.id)]
		]);
		const counts = await this.db.query<{ n: number }[][]>(queries.join('\n'), {
			silent,
			me,
			like: LIKE,
			...Object.fromEntries(ids)
		});
		return rows.map((row, i) => ({
			row,
			comments: counts[3 * i]?.[0]?.n ?? 0,
			reactions: counts[3 * i + 1]?.[0]?.n ?? 0,
			liked: !!counts[3 * i + 2]?.[0]?.n
		}));
	}

	/** The hashtags of each visible post since then. */
	async findTagsSince(since: Date, without: string[]): Promise<string[][]> {
		const [tags] = await this.db.query<[string[][]]>(
			`SELECT VALUE tags FROM post WHERE ${VISIBLE} AND created_at > $since
				AND id.created_by NOT IN $without AND type::is::array(tags)`,
			{ since, without }
		);
		return tags ?? [];
	}

	/** People with a visible post since then: most followed first, then whoever posted last. */
	async findActive(
		since: Date,
		without: string[],
		limit: number
	): Promise<{ did: string; last_post_at: Date }[]> {
		const [rows] = await this.db.query<[{ did: string; last_post_at: Date }[]]>(
			`SELECT *, count((SELECT VALUE id FROM user_follow WHERE followed_did = $parent.did))
				AS followers FROM (
					SELECT id.created_by AS did, time::max(created_at) AS last_post_at FROM post
					WHERE ${VISIBLE} AND created_at > $since AND id.created_by NOT IN $without
					GROUP BY did
				)
				WHERE did NOT IN (SELECT VALUE account_id.did FROM profile WHERE bot = true)
				AND did NOT IN (SELECT VALUE did FROM user WHERE suggest_me = false)
				ORDER BY followers DESC, last_post_at DESC LIMIT ${Math.max(1, Math.floor(limit))}`,
			{ since, without }
		);
		return rows ?? [];
	}

	/** Posts from before hashtags, and those that came with an import. */
	async findWithoutTags(limit: number): Promise<PostRow[]> {
		const [rows] = await this.db.query<[PostRow[]]>(
			`SELECT * FROM post WHERE tags IS NONE LIMIT ${Math.max(1, Math.floor(limit))}`
		);
		return rows ?? [];
	}

	/**
	 * Change-detection digest for the public hash. Port of syr's `digestByDid`,
	 * with syr's `status = 'published'` typo corrected to `'completed'` (the
	 * only two statuses are draft/completed) so the post digest actually flips
	 * when a public post is published.
	 */
	async digestByDid(did: string): Promise<{ count: number; latestUpdatedAt: string | null }> {
		const result = await this.db.query<[{ cnt: number; latest: string | Date | null }[]]>(
			`SELECT count() AS cnt, math::max(updated_at) AS latest
			 FROM post
			 WHERE id.created_by = $did AND status = 'completed' AND hidden != true
			 GROUP ALL`,
			{ did }
		);
		const row = result[0]?.[0];
		if (!row) return { count: 0, latestUpdatedAt: null };
		return {
			count: row.cnt ?? 0,
			latestUpdatedAt: row.latest ? new Date(row.latest).toISOString() : null
		};
	}

	/**
	 * Merge + UNSET in one shot — needed for blog↔media type switches, where
	 * `merge` alone can't clear the now-irrelevant columns. Two statements
	 * against the same owner-held record (no cross-user concurrency to guard).
	 */
	async mergeWithUnset(
		did: string,
		localId: string,
		data: Partial<PostRow>,
		keysToUnset: string[]
	): Promise<PostRow> {
		const safeKeys = keysToUnset.filter((k) => /^\w+$/.test(k));
		if (safeKeys.length) {
			await this.db.query(`UPDATE $id UNSET ${safeKeys.join(', ')};`, {
				id: this.compositeId(did, localId)
			});
		}
		return this.mergeByComposite(did, localId, data);
	}
}

/** One for each person and post. Stays when the mention is taken out, so that nobody is told twice. */
export interface PostMentionRow extends Record<string, unknown> {
	id: RecordId;
	/** Who was mentioned. */
	did: string;
	post_did: string;
	post_id: string;
	/** It isn't in the post any more. */
	gone?: boolean;
	created_at: Date;
}

@Injectable()
export class PostMentionRepository extends BaseRepository<PostMentionRow> {
	protected tableName = 'post_mention';
	constructor(db: DbService) {
		super(db);
	}

	/**
	 * Null if it was there already, also when two requests come at once. Not with
	 * INSERT IGNORE: in 2.6 that leaves the same record in an index twice.
	 */
	async add(did: string, post_did: string, post_id: string): Promise<PostMentionRow | null> {
		const id = new RecordId('post_mention', [post_did, post_id, did]);
		try {
			return await this.createWithId(id, { did, post_did, post_id, created_at: new Date() });
		} catch (err) {
			if (await this.findById(id)) return null;
			throw err;
		}
	}

	/** Mentions of someone in posts that can be seen, newest first. */
	async findFor(
		did: string,
		options: { without: string[]; after?: PostCursor | null; limit: number }
	): Promise<{ mention: PostMentionRow; post: PostRow }[]> {
		const { without, after } = options;
		const [mentions] = await this.db.query<[(PostMentionRow & { post: PostRow })[]]>(
			`SELECT * FROM (
				SELECT *, (SELECT * FROM ONLY type::thing('post', { created_by: $parent.post_did, id: $parent.post_id })) AS post
				FROM post_mention WHERE did = $did AND gone != true AND post_did NOT IN $without
			) WHERE ${after ? '(created_at < $at OR (created_at = $at AND post_id < $id)) AND ' : ''}post.visibility = 'public' AND post.status = 'completed' AND post.hidden != true
			ORDER BY created_at DESC, post_id DESC LIMIT ${Math.max(1, Math.floor(options.limit))}`,
			{ did, without, at: after?.at, id: after?.id }
		);
		return (mentions ?? []).map(({ post, ...mention }) => ({
			mention: mention as PostMentionRow,
			post
		}));
	}
}
