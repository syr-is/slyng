import {
	BadRequestException,
	Injectable,
	Logger,
	NotFoundException,
	OnApplicationBootstrap
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Subject } from 'rxjs';
import {
	extractDid,
	extractLocalId,
	mentionsIn,
	normalizeTag,
	tagsIn,
	WsOp,
	type FeedPage,
	type FeedPost,
	type FeedUpdate,
	type PopularTag,
	type PostMention,
	type PostMentionPage,
	type SuggestedPerson
} from '@slyng/types';
import { UserRepository } from '../auth/user.repository';
import { ChatGateway } from '../gateway/chat.gateway';
import { UserBlockRepository, UserIgnoreRepository } from '../relation/relation.repository';
import { IdentityAliasRepository } from './identity-alias.repository';
import { FollowRepository } from './idp-interaction.repository';
import {
	isVisible,
	PostMentionRepository,
	PostRepository,
	type CountedPost,
	type PostCursor,
	type PostRow
} from './idp-post.repository';
import { IdpAuditService } from './idp-audit.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE = 20;
const MAX_PAGE = 50;
const SUGGESTIONS = 12;
const POPULAR = 20;

/** Somebody who should get a notification. */
export interface NewMention {
	did: string;
	post: FeedPost;
}

type Written = Pick<Partial<PostRow>, 'title' | 'description' | 'content' | 'content_type'>;

/** What someone wrote in a post, as Markdown. */
function textOf(row: Written): string {
	const content =
		row.content_type === 'html'
			? (row.content ?? '')
					.replace(/<(a|code|pre|style|script)\b[\s\S]*?<\/\1\s*>/gi, ' ')
					.replace(/<[^>]*>/g, ' ')
			: (row.content ?? '');
	return [row.title, row.description, content].filter(Boolean).join('\n\n');
}

export const tagsOf = (row: Written): string[] => tagsIn(textOf(row));

export const toCursor = (at: Date | string, id: string): string =>
	Buffer.from(JSON.stringify([new Date(at).getTime(), id])).toString('base64url');

export function fromCursor(cursor?: string): PostCursor | null {
	if (!cursor) return null;
	try {
		const [time, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as unknown[];
		const at = new Date(time as number);
		if (typeof time === 'number' && typeof id === 'string' && !isNaN(+at)) return { at, id };
	} catch {
		// Falls through to the refusal below.
	}
	throw new BadRequestException('This is not the address of a page');
}

/** Lists of posts of this site, and who hears of a post. */
@Injectable()
export class FeedService implements OnApplicationBootstrap {
	private readonly logger = new Logger(FeedService.name);
	/** For the notifications, which depend on this module. */
	readonly mentioned = new Subject<NewMention>();

	constructor(
		private readonly config: ConfigService,
		private readonly posts: PostRepository,
		private readonly mentions: PostMentionRepository,
		private readonly follows: FollowRepository,
		private readonly blocks: UserBlockRepository,
		private readonly ignores: UserIgnoreRepository,
		private readonly users: UserRepository,
		private readonly aliases: IdentityAliasRepository,
		private readonly audit: IdpAuditService,
		private readonly gateway: ChatGateway
	) {}

	onApplicationBootstrap(): void {
		void this.fillTags().catch((err: Error) =>
			this.logger.error(`Hashtags of older posts failed: ${err.message}`)
		);
	}

	/** For posts that were stored by something else than `PostService`. */
	async fillTags(): Promise<void> {
		for (;;) {
			const rows = await this.posts.findWithoutTags(200);
			for (const row of rows) {
				await this.posts.mergeByComposite(extractDid(row.id), extractLocalId(row.id), {
					tags: tagsOf(row)
				});
			}
			if (rows.length < 200) return;
		}
	}

	// ── Lists ──

	async home(me: string, cursor?: string, limit?: number): Promise<FeedPage> {
		const follows = await this.follows.findByFollower(me);
		return this.page(me, { authors: [me, ...follows.map((f) => f.followed_did)] }, cursor, limit);
	}

	explore(me: string, cursor?: string, limit?: number): Promise<FeedPage> {
		return this.page(me, {}, cursor, limit);
	}

	async tagged(me: string, name: string, cursor?: string, limit?: number): Promise<FeedPage> {
		const tag = normalizeTag(name);
		return tag ? this.page(me, { tag }, cursor, limit) : { items: [], next: null };
	}

	/** One post as it is in the lists. */
	async one(me: string, did: string, localId: string): Promise<FeedPost> {
		const row = await this.posts.findByComposite(did, localId);
		const silent = await this.blocks.eitherWay(me);
		if (!row || !isVisible(row) || silent.includes(did)) {
			throw new NotFoundException('Post not found');
		}
		return this.toFeed((await this.posts.counted([row], silent, me))[0]);
	}

	async popularTags(me: string): Promise<PopularTag[]> {
		const { without } = await this.unwanted(me);
		const counts = new Map<string, number>();
		for (const tags of await this.posts.findTagsSince(new Date(Date.now() - 7 * DAY_MS), without)) {
			for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
		}
		return [...counts]
			.map(([tag, count]) => ({ tag, count }))
			.sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
			.slice(0, POPULAR);
	}

	async suggestions(me: string): Promise<SuggestedPerson[]> {
		const [{ without }, follows] = await Promise.all([
			this.unwanted(me),
			this.follows.findByFollower(me)
		]);
		const people = await this.posts.findActive(
			new Date(Date.now() - 30 * DAY_MS),
			[me, ...without, ...follows.map((f) => f.followed_did)],
			SUGGESTIONS
		);
		return people.map(({ did, last_post_at }) => ({
			did,
			instance_url: this.site(),
			last_post_at: new Date(last_post_at).toISOString()
		}));
	}

	async mentionsOf(me: string, cursor?: string, limit?: number): Promise<PostMentionPage> {
		const { without, silent } = await this.unwanted(me);
		const size = this.size(limit);
		const found = await this.mentions.findFor(me, {
			without,
			after: fromCursor(cursor),
			limit: size + 1
		});
		const shown = found.slice(0, size);
		const counted = await this.posts.counted(
			shown.map((f) => f.post),
			silent,
			me
		);
		const last = shown.at(-1)?.mention;
		return {
			items: shown.map(({ mention }, i) => ({
				post: this.toFeed(counted[i]),
				created_at: new Date(mention.created_at).toISOString()
			})),
			next: found.length > size && last ? toCursor(last.created_at, last.post_id) : null
		};
	}

	private async page(
		me: string,
		which: { authors?: string[]; tag?: string },
		cursor?: string,
		limit?: number
	): Promise<FeedPage> {
		const size = this.size(limit);
		const after = fromCursor(cursor);
		const found = await this.posts.findVisible({
			...which,
			...(await this.unwanted(me)),
			me,
			after,
			limit: size + 1
		});
		const shown = found.slice(0, size);
		const last = shown.at(-1)?.row;
		return {
			items: shown.map((post) => this.toFeed(post)),
			next: found.length > size && last ? toCursor(last.created_at, extractLocalId(last.id)) : null
		};
	}

	/** Whose posts someone doesn't get, and of those, whose answers aren't counted either. */
	private async unwanted(me: string): Promise<{ without: string[]; silent: string[] }> {
		const [silent, ignored] = await Promise.all([
			this.blocks.eitherWay(me),
			this.ignores.findMany({ user_id: me })
		]);
		return { silent, without: [...silent, ...ignored.map((i) => i.ignored_id)] };
	}

	// ── News ──

	/** Call this after every change of a post, with how it was before. */
	changed(before: PostRow | null, after: PostRow | null): void {
		const row = after ?? before;
		if (!row) return;
		const was = !!before && isVisible(before);
		const is = !!after && isVisible(after);
		if (was || is) {
			const update: FeedUpdate = {
				did: extractDid(row.id),
				local_id: extractLocalId(row.id),
				kind: !is ? 'gone' : was ? 'changed' : 'new',
				// Also those it had, so that it leaves their pages.
				tags: [...new Set([...((was && before?.tags) || []), ...((is && after?.tags) || [])])]
			};
			this.gateway.emitToEveryone({ op: WsOp.FEED_UPDATE, d: update });
		}
		void this.updateMentions(row, is, !after).catch((err: Error) =>
			this.logger.error(`Mentions of a post failed: ${err.message}`)
		);
	}

	private async updateMentions(row: PostRow, visible: boolean, deleted: boolean): Promise<void> {
		const post = { post_did: extractDid(row.id), post_id: extractLocalId(row.id) };
		if (deleted) return this.mentions.deleteWhere(post);
		// Those stay as they are while nobody can see the post.
		if (!visible) return;
		const wanted = new Set(mentionsIn(textOf(row)).map((did) => this.aliases.current(did)));
		const known = await this.mentions.findMany(post);
		for (const mention of known) {
			const gone = !wanted.has(mention.did);
			if (gone !== !!mention.gone) await this.mentions.merge(mention.id, { gone });
			wanted.delete(mention.did);
		}
		wanted.delete(post.post_did);
		if (!wanted.size) return;

		const silent = await this.blocks.eitherWay(post.post_did);
		const [counted] = await this.posts.counted([row], silent);
		for (const did of wanted) {
			if (silent.includes(did) || !(await this.users.findOne({ did }))) continue;
			if (await this.ignores.findOne({ user_id: did, ignored_id: post.post_did })) continue;
			const mention = await this.mentions.add(did, post.post_did, post.post_id);
			if (!mention) continue;
			const d: PostMention = {
				post: this.toFeed(counted),
				created_at: new Date(mention.created_at).toISOString()
			};
			this.gateway.emitToUser(did, { op: WsOp.POST_MENTION, d });
			this.mentioned.next({ did, post: d.post });
		}
	}

	// ── For admins of the site ──

	/** Whoever calls this has checked that it is an admin. */
	async setHidden(admin: string, did: string, localId: string, hidden: boolean): Promise<void> {
		const before = await this.posts.findByComposite(did, localId);
		// Nobody, admins included, learns of posts that aren't public.
		if (!before || !isVisible({ ...before, hidden: false })) {
			throw new NotFoundException('Post not found');
		}
		if (!!before.hidden === hidden) return;
		const after = await this.posts.mergeByComposite(did, localId, { hidden });
		this.gateway.broadcastProfileUpdate(did);
		this.changed(before, after);
		void this.audit.record({
			actorDid: admin,
			action: hidden ? 'post_hide' : 'post_show',
			targetKind: 'post',
			targetId: localId,
			metadata: { did }
		});
	}

	// ── Helpers ──

	private size(limit?: number): number {
		return Math.min(MAX_PAGE, Math.max(1, Math.floor(limit || PAGE)));
	}

	private site(): string {
		return this.config.get<string>('PUBLIC_URL', 'http://localhost:5174').replace(/\/+$/, '');
	}

	private toFeed({ row, comments, reactions, liked }: CountedPost): FeedPost {
		return {
			did: extractDid(row.id),
			local_id: extractLocalId(row.id),
			instance_url: this.site(),
			type: row.type,
			visibility: row.visibility,
			status: row.status,
			...(row.title && { title: row.title }),
			...(row.description && { description: row.description }),
			...(row.type === 'blog'
				? { content_type: row.content_type, content: row.content ?? '' }
				: {
						media_urls: row.media_urls ?? [],
						...(row.media_sizes?.length && { media_sizes: row.media_sizes }),
						display_mode: row.display_mode
					}),
			tags: row.tags ?? [],
			comment_count: comments,
			reaction_count: reactions,
			liked,
			created_at: new Date(row.created_at).toISOString(),
			updated_at: new Date(row.updated_at).toISOString()
		};
	}
}
