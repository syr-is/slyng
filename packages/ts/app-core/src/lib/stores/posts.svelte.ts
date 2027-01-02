/**
 * Posts resolver — fetches a user's public posts from their syr instance.
 * Mirrors the stories store pattern: SvelteMap cache, manifest-based
 * endpoint resolution, PROFILE_UPDATE invalidation, lazy fetch on demand.
 */

import { SvelteMap } from 'svelte/reactivity';
import { WsOp, type MediaSize } from '@slyng/types';
import { onWsEvent } from './ws.svelte';
import { resolveManifest } from './profiles.svelte';
import { proxied } from '../utils/proxy';
import { followIds } from '../utils/rename-id';

export interface Post {
	did: string;
	local_id: string;
	type: 'blog' | 'media';
	title: string | null;
	description: string | null;
	visibility: string;
	status: string;
	created_at: string;
	updated_at: string;
	media_urls?: string[];
	media_sizes?: MediaSize[];
	display_mode?: string;
	content_type?: string;
	content?: string;
	/** An admin of the site hid it. Only in one's own list. */
	hidden?: boolean;
}

export interface PostBundle {
	did: string;
	posts: Post[];
	total: number;
	loading: boolean;
	error?: boolean;
}

interface Pagination {
	total: number;
}
type PostsResponse =
	| { data: Post[]; pagination?: Pagination }
	/** Slyng sites before 1.4.3. */
	| { data: { posts: Post[]; pagination?: Pagination } };

/** One page of someone's public posts with their text, from wherever they are. */
export async function fetchPostPage(
	did: string,
	instanceUrl: string,
	{ limit, offset }: { limit: number; offset: number }
): Promise<{ posts: Post[]; total?: number }> {
	const manifest = await resolveManifest(did, instanceUrl);
	return readPage(`${manifest.endpoints.posts}?full=1&limit=${limit}&offset=${offset}`);
}

async function readPage(url: string): Promise<{ posts: Post[]; total?: number }> {
	// no-store: this SvelteMap is the cache of record and this fetch only
	// runs on a miss or after a PROFILE_UPDATE invalidation, so bypass the
	// media proxy's max-age=60 or a fresh post lags up to a minute.
	const res = await fetch(proxied(url), { cache: 'no-store' });
	if (!res.ok) throw new Error('posts fetch failed');
	const body = (await res.json()) as PostsResponse;
	const { posts, pagination } =
		'posts' in body.data ? body.data : { posts: body.data, pagination: undefined, ...body };
	return { posts: posts ?? [], total: pagination?.total };
}

const cache = new SvelteMap<string, PostBundle>();
const inflight = new Map<string, Promise<void>>();
const instanceUrls = new Map<string, string>();

async function fetchAndCache(did: string, instanceUrl: string, limit = 30, offset = 0) {
	try {
		const { posts, total } = await fetchPostPage(did, instanceUrl, { limit, offset });
		cache.set(did, {
			did,
			posts,
			total: total ?? 0,
			loading: false
		});
	} catch {
		cache.set(did, { did, posts: [], total: 0, loading: false, error: true });
	} finally {
		inflight.delete(did);
	}
}

export function resolvePosts(did: string, instanceUrl?: string): PostBundle {
	const cached = cache.get(did);
	if (cached) return cached;

	if (instanceUrl && !inflight.has(did)) {
		instanceUrls.set(did, instanceUrl);
		inflight.set(did, fetchAndCache(did, instanceUrl));
	}

	return { did, posts: [], total: 0, loading: !!instanceUrl };
}

export async function loadMorePosts(
	did: string,
	instanceUrl: string,
	offset: number
): Promise<Post[]> {
	try {
		const { posts, total } = await fetchPostPage(did, instanceUrl, { limit: 30, offset });
		const existing = cache.get(did);
		if (existing) {
			cache.set(did, {
				...existing,
				posts: [...existing.posts, ...posts],
				total: total ?? existing.total
			});
		}
		return posts;
	} catch {
		return [];
	}
}

export function invalidatePosts(did: string) {
	cache.delete(did);
	inflight.delete(did);
	const url = instanceUrls.get(did);
	if (url) {
		inflight.set(did, fetchAndCache(did, url));
	}
}

onWsEvent(WsOp.PROFILE_UPDATE, (raw) => {
	const d = raw as { did?: string };
	if (d?.did) invalidatePosts(d.did);
});

followIds(() => [cache, instanceUrls]);
