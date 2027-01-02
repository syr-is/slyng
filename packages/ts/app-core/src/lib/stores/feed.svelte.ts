/**
 * Lists of posts: those of the people someone follows, all of this site, and
 * those with a hashtag. New posts wait to be let in, so that nothing moves while
 * reading, while edits and deletions show at once.
 */
import {
	LIKE,
	MediaDisplayModeSchema,
	MediaSizeSchema,
	tagsIn,
	WsOp,
	type FeedPage,
	type FeedPost,
	type FeedUpdate,
	type PopularTag,
	type PublicReaction,
	type SuggestedPerson
} from '@slyng/types';
import { SvelteSet } from 'svelte/reactivity';
import { idpJson, RequestError } from '../idp-fetch';
import { isLocalIdentity } from '../upload/idp-upload';
import { toggleReaction } from '../upload/interactions';
import { getAuth } from './auth.svelte';
import { compareTop, inOrder, postKey, type Source } from './feed-order';
import { listFollowing } from './follows.svelte';
import { fetchPostPage, type Post } from './posts.svelte';
import { watchProfiles } from './profiles.svelte';
import { getRelations } from './relations.svelte';
import { onWsEvent } from './ws.svelte';

/** Another site may not say how many answered. */
export type FeedItem = Omit<FeedPost, 'comment_count' | 'reaction_count'> & {
	comment_count: number | null;
	reaction_count: number | null;
};

export type FeedKind = { kind: 'home' } | { kind: 'explore' } | { kind: 'tag'; tag: string };

const PAGE = 20;
const REMOTE_MS = 8000;
/** Other sites that take longer than this together come later, as new posts. */
const PATIENCE_MS = 5000;
const AT_ONCE = 8;

const auth = getAuth();
const relations = getRelations();
const postPath = (did: string, id: string) => `${encodeURIComponent(did)}/${encodeURIComponent(id)}`;

/** One place to load posts from. */
interface Place extends Source<FeedItem> {
	/** Of someone on another site. This site's own place has none. */
	did?: string;
	/** It didn't answer in time. */
	late?: boolean;
	/** From the newest on, or after what is loaded. */
	load: (fromTop: boolean) => Promise<Source<FeedItem>>;
}

function sitePlace(path: string): Place {
	let next: string | null = null;
	const place: Place = {
		items: [],
		done: false,
		load: async (fromTop) => {
			const query = new URLSearchParams({ limit: String(PAGE) });
			if (!fromTop && next) query.set('cursor', next);
			const page = await idpJson<FeedPage>(`${path}?${query}`);
			// Looking at the top again doesn't move where the list goes on.
			if (!fromTop || !place.items.length) next = page.next;
			return { items: page.items, done: page.next === null };
		}
	};
	return place;
}

const after = (ms: number): Promise<null> =>
	new Promise((done) => setTimeout(() => done(null), Math.max(0, ms)));

const inTime = <T>(work: Promise<T>): Promise<T> =>
	Promise.race([
		work,
		new Promise<never>((_, fail) => setTimeout(() => fail(new Error('Too slow')), REMOTE_MS))
	]);

/** What another site says is taken with care: it is only about that person, and never from the future. */
export function fromElsewhere(post: Post, did: string, instance_url: string): FeedItem | null {
	const at = Date.parse(post?.created_at);
	if (typeof post?.local_id !== 'string' || !(at <= Date.now() + 60_000)) return null;
	if (post.visibility !== 'public' || post.status !== 'completed') return null;
	const text = [post.title, post.description, post.content].filter(Boolean).join('\n\n');
	return {
		did,
		local_id: post.local_id,
		instance_url,
		type: post.type === 'media' ? 'media' : 'blog',
		visibility: 'public',
		status: 'completed',
		title: post.title ?? undefined,
		description: post.description ?? undefined,
		content_type: post.content_type === 'html' ? 'html' : 'markdown',
		content: post.content,
		media_urls: Array.isArray(post.media_urls) ? post.media_urls.map(String) : undefined,
		media_sizes: MediaSizeSchema.array().safeParse(post.media_sizes).data,
		display_mode: MediaDisplayModeSchema.safeParse(post.display_mode).data,
		created_at: new Date(at).toISOString(),
		updated_at: post.updated_at,
		tags: tagsIn(text),
		comment_count: null,
		reaction_count: null,
		liked: liked.has(postKey({ did, local_id: post.local_id }))
	};
}

function remotePlace(did: string, url: string): Place {
	let seen = 0;
	return {
		did,
		items: [],
		done: false,
		load: async (fromTop) => {
			const offset = fromTop ? 0 : seen;
			const { posts, total } = await inTime(fetchPostPage(did, url, { limit: PAGE, offset }));
			if (!fromTop) seen += posts.length;
			return {
				items: posts.flatMap((post) => fromElsewhere(post, did, url) ?? []),
				done: posts.length === 0 || (total !== undefined && offset + posts.length >= total)
			};
		}
	};
}

/** The hearts on posts of other sites. This site keeps them, and knows of its own posts itself. */
const liked = new SvelteSet<string>();
let likesOf: string | null = null;
export async function loadLikes(): Promise<void> {
	const did = auth.identity?.did;
	if (!did || likesOf === did) return;
	likesOf = did;
	try {
		const { data } = await idpJson<{ data: PublicReaction[] }>(
			`/public/reactions/${encodeURIComponent(did)}?limit=100`
		);
		liked.clear();
		for (const r of data) {
			if (r.parent_type === 'post' && r.value === LIKE) liked.add(`${r.parent_did}/${r.parent_id}`);
		}
	} catch {
		likesOf = null;
	}
}

/** Of posts that come without it, from another site or on someone's page. */
export const hasLiked = (post: { did: string; local_id: string; liked?: boolean }): boolean =>
	post.liked ?? liked.has(postKey(post));

/** Puts the heart on a post, or takes it off. Says which it was. */
export async function likePost(post: { did: string; local_id: string }): Promise<boolean> {
	const { action } = await toggleReaction({
		parent_type: 'post',
		parent_did: post.did,
		parent_id: post.local_id,
		kind: 'unicode',
		value: LIKE
	});
	if (action === 'created') liked.add(postKey(post));
	else liked.delete(postKey(post));
	return action === 'created';
}

export class FeedList {
	#places = $state.raw<Place[]>([]);
	/** Changes with every change inside of a place. */
	#version = $state(0);
	#limit = $state(PAGE);
	#waiting = $state.raw<FeedItem[]>([]);
	/** So many are new that they don't join up with what is shown. */
	#gap = $state(false);
	#started = $state(false);
	#busy = $state(false);
	#failed = $state(false);

	#gone = new Set<string>();
	#follows = $state.raw(new Set<string>());
	#run = 0;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#off: (() => void)[] = [];

	#list = $derived.by(() => {
		void this.#version;
		return inOrder(this.#places, this.#limit);
	});

	constructor(readonly which: FeedKind) {}

	get items(): FeedItem[] {
		return this.#list.shown;
	}
	get more(): boolean {
		return this.#list.more;
	}
	/** Nothing was loaded yet. */
	get loading(): boolean {
		return !this.#started && !this.#failed;
	}
	get loadingMore(): boolean {
		return this.#busy;
	}
	get failed(): boolean {
		return this.#failed;
	}
	/** Of the home feed, once it is loaded. */
	get followsNobody(): boolean {
		return this.#started && this.#follows.size === 0;
	}
	/** How many new posts wait. */
	get waiting(): number {
		return this.#waiting.length;
	}

	/** Call `close` when the list leaves the screen. */
	open(): void {
		const reload = () => void this.reload();
		this.#off = [
			onWsEvent(WsOp.FEED_UPDATE, (d) => this.#news(d as FeedUpdate)),
			onWsEvent(WsOp.PROFILE_UPDATE, (d) => {
				const { did } = d as { did?: string };
				const place = did && this.#places.find((p) => p.did === did);
				if (place) void this.#look([place]);
			}),
			// Also after the connection was lost: whatever happened meanwhile.
			onWsEvent(WsOp.READY, () => {
				if (!this.#started) return;
				this.#watch();
				void this.#look(this.#places);
			}),
			...[
				WsOp.BLOCK_UPDATE,
				WsOp.BLOCKED_BY_UPDATE,
				WsOp.IGNORE_UPDATE,
				WsOp.IDENTITY_CHANGED,
				...(this.which.kind === 'home' ? [WsOp.FOLLOW_UPDATE] : [])
			].map((op) => onWsEvent(op, reload))
		];
		void this.reload();
	}

	close(): void {
		for (const off of this.#off) off();
		this.#off = [];
		clearTimeout(this.#timer);
		this.#run++;
	}

	/** From the start. What is shown stays until the new list is there. */
	async reload(): Promise<void> {
		const run = ++this.#run;
		this.#failed = false;
		try {
			const places = await this.#findPlaces();
			await this.#fill(places, PAGE);
			if (run !== this.#run) return;
			this.#limit = PAGE;
			this.#waiting = [];
			this.#gap = false;
			this.#places = places;
			this.#version++;
			this.#started = true;
			this.#busy = false;
			this.#watch();
			const late = places.filter((place) => place.late);
			if (late.length) void this.#look(late);
		} catch {
			if (run === this.#run) this.#failed = !this.#started;
		}
	}

	async loadMore(): Promise<void> {
		if (this.#busy) return;
		const run = this.#run;
		this.#busy = true;
		try {
			const limit = this.#list.shown.length + PAGE;
			await this.#fill(this.#places, limit);
			if (run !== this.#run) return;
			this.#limit = limit;
			this.#version++;
		} finally {
			if (run === this.#run) this.#busy = false;
		}
	}

	showNew(): void {
		if (this.#gap) return void this.reload();
		for (const post of this.#waiting) this.#insert(post);
		this.#limit += this.#waiting.length;
		this.#waiting = [];
		this.#version++;
	}

	/** A post of one's own, which doesn't have to wait. */
	add(post: FeedItem): void {
		const key = postKey(post);
		this.#waiting = this.#waiting.filter((item) => postKey(item) !== key);
		if (this.#find(key)) return this.#replace(post);
		this.#insert(post);
		this.#limit++;
		this.#version++;
	}

	remove(key: string): void {
		this.#gone.add(key);
		this.#waiting = this.#waiting.filter((item) => postKey(item) !== key);
		for (const place of this.#places) {
			place.items = place.items.filter((item) => postKey(item) !== key);
		}
		this.#version++;
	}

	// ── Places ──

	async #findPlaces(): Promise<Place[]> {
		const { which } = this;
		if (which.kind === 'explore') return [sitePlace('/feed/explore')];
		if (which.kind === 'tag') return [sitePlace(`/tags/${encodeURIComponent(which.tag)}`)];
		const follows = await listFollowing();
		this.#follows = new Set(follows.map((f) => f.followed_did));
		const elsewhere = new Map<string, string>();
		for (const { followed_did: did, followed_provider_url: url } of follows) {
			if (!url || relations.isBlocked(did) || relations.isIgnored(did)) continue;
			if (!(await isLocalIdentity(url))) elsewhere.set(did, url);
		}
		if (elsewhere.size) await loadLikes();
		return [
			sitePlace('/feed'),
			...[...elsewhere].map(([did, url]) => remotePlace(did, url))
		];
	}

	/** Loads until there are `limit` posts whose order is certain, or nothing is left. */
	async #fill(places: Place[], limit: number): Promise<void> {
		const until = Date.now() + PATIENCE_MS;
		for (let round = 0; round < 20; round++) {
			const { shown, behind } = inOrder(places, limit);
			if (shown.length >= limit || !behind.length) return;
			const left = behind.map((i) => places[i]);
			const work = async () => {
				for (let place = left.pop(); place; place = left.pop()) {
					await this.#next(place, until);
				}
			};
			await Promise.all(Array.from({ length: Math.min(AT_ONCE, left.length) }, work));
		}
	}

	async #next(place: Place, until: number): Promise<void> {
		try {
			const page = await (place.did
				? Promise.race([place.load(false), after(until - Date.now())])
				: place.load(false));
			if (!page) {
				place.late = true;
				place.done = true;
				return;
			}
			const had = new Set(place.items.map(postKey));
			const added = this.#wanted(page.items).filter((item) => !had.has(postKey(item)));
			place.items = [...place.items, ...added];
			// Nothing but posts it had: asking again would go on forever.
			place.done = page.done || (!!place.did && !page.items.some((i) => !had.has(postKey(i))));
		} catch (err) {
			// One site that is down doesn't keep the others from showing.
			if (!place.did) throw err;
			place.done = true;
		}
	}

	#wanted(items: FeedItem[]): FeedItem[] {
		return items.filter((item) => !this.#gone.has(postKey(item)));
	}

	#watch(): void {
		const away = this.#places.flatMap(({ did, items }) =>
			did && items[0] ? [{ did, instance_url: items[0].instance_url }] : []
		);
		watchProfiles(away);
	}

	// ── News ──

	#news(update: FeedUpdate): void {
		const key = postKey(update);
		if (update.kind === 'gone') return this.remove(key);
		this.#gone.delete(key);
		const mine = update.did === auth.identity?.did;
		const known = this.#find(key) ?? this.#waiting.find((item) => postKey(item) === key);
		if (known || (mine && this.#belongs(update))) return void this.#refetch(update);
		if (!this.#belongs(update)) return;
		// Not everyone who is connected at the same moment.
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => void this.#look([this.#places[0]]), 200 + Math.random() * 800);
	}

	#belongs({ did, tags }: Pick<FeedUpdate, 'did' | 'tags'>): boolean {
		const { which } = this;
		if (which.kind === 'explore') return true;
		if (which.kind === 'tag') return tags.includes(which.tag);
		return did === auth.identity?.did || this.#follows.has(did);
	}

	async #refetch({ did, local_id }: FeedUpdate): Promise<void> {
		const key = postKey({ did, local_id });
		try {
			const post = await idpJson<FeedPost>(`/feed/posts/${postPath(did, local_id)}`);
			if (this.#gone.has(key)) return;
			if (!this.#belongs(post)) this.#take(key);
			else if (this.#find(key)) this.#replace(post);
			else if (did === auth.identity?.did) this.add(post);
			else this.#waiting = this.#waiting.map((item) => (postKey(item) === key ? post : item));
		} catch (err) {
			if (err instanceof RequestError && err.status === 404) this.#take(key);
		}
	}

	/** Out of this list, though it may come back. */
	#take(key: string): void {
		this.remove(key);
		this.#gone.delete(key);
	}

	/** Loads the newest again. What wasn't there has to wait, the rest is brought up to date. */
	async #look(places: Place[]): Promise<void> {
		const run = this.#run;
		await Promise.all(
			places.map(async (place) => {
				if (!place) return;
				const top = await place.load(true).catch(() => null);
				if (!top || run !== this.#run) return;
				const items = this.#wanted(top.items);
				const { fresh, kept } = compareTop(place.items, { items, done: top.done });
				const all = fresh.length > 0 && fresh.length === items.length;
				if (all && (!top.done || place.late)) this.#gap = true;
				place.items = kept;
				const mine = (item: FeedItem) => item.did === auth.identity?.did;
				fresh.filter(mine).forEach((post) => this.add(post));
				const others = fresh.filter((item) => !mine(item));
				const isNew = new Set(others.map(postKey));
				this.#waiting = [
					...this.#waiting.filter((item) => !isNew.has(postKey(item))),
					...others
				];
			})
		);
		if (run !== this.#run) return;
		this.#version++;
		// Nothing is there that they could push away.
		if (this.#waiting.length && !this.items.length && !this.more) this.showNew();
	}

	#find(key: string): FeedItem | undefined {
		for (const { items } of this.#places) {
			const found = items.find((item) => postKey(item) === key);
			if (found) return found;
		}
	}

	#replace(post: FeedItem): void {
		const key = postKey(post);
		for (const place of this.#places) {
			place.items = place.items.map((item) => (postKey(item) === key ? post : item));
		}
		this.#version++;
	}

	#insert(post: FeedItem): void {
		const place = this.#places.find((p) => p.did === post.did) ?? this.#places[0];
		if (place) place.items = [post, ...place.items.filter((i) => postKey(i) !== postKey(post))];
	}
}

// ── Around the lists ──

export const loadSuggestions = () => idpJson<SuggestedPerson[]>('/feed/suggestions');
export const loadPopularTags = () => idpJson<PopularTag[]>('/tags/popular');
export const loadFeedPost = (did: string, localId: string) =>
	idpJson<FeedPost>(`/feed/posts/${postPath(did, localId)}`);

/** For admins of the site. Its author still sees it. */
export const setPostHidden = (did: string, localId: string, hidden: boolean) =>
	idpJson(`/posts/${postPath(did, localId)}/hidden`, { method: hidden ? 'POST' : 'DELETE' });
