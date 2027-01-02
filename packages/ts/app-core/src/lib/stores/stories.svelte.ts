/**
 * Active (24h) stories, from two places: the public ones from wherever
 * someone's account is, and those this server only shows to you, as a friend.
 * The latter come with links that end, so they are fetched again before.
 */

import { SvelteMap } from 'svelte/reactivity';
import { WsOp, type PersonStories, type StoryAudience } from '@slyng/types';
import { onWsEvent } from './ws.svelte';
import { getAuth } from './auth.svelte';
import { ensureFollowGraph, getFollows } from './follows.svelte';
import { resolveManifest } from './profiles.svelte';
import { getRelations } from './relations.svelte';
import { idpJson } from '../idp-fetch';
import { proxied } from '../utils/proxy';
import { followIds } from '../utils/rename-id';

export interface StorySlide {
	id: string;
	mime_type: string;
	url: string;
	published_at: string;
	width?: number | null;
	height?: number | null;
	duration_seconds?: number | null;
	/** Absent if it came from a public address. */
	audience?: StoryAudience;
	/** When `url` ends, if it does. */
	expires_at?: string | null;
}

export interface StoryBundle {
	did: string;
	slides: StorySlide[];
	loading: boolean;
	error?: boolean;
}

/** How long before a link ends there should be a new one. */
const AHEAD_MS = 2 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const auth = getAuth();
const relations = getRelations();
const follows = getFollows();

const cache = new SvelteMap<string, StoryBundle>();
const inflight = new Map<string, Promise<void>>();
const instanceUrls = new Map<string, string>(); // did → instanceUrl for re-fetch

/** Your own, and those of friends and people you follow, the latest first. */
const shown = new SvelteMap<string, PersonStories>();
let asked = false;
/** Whose `shown` is. Nobody else who signs in here gets to see it. */
let viewer: string | undefined;
let renewal: ReturnType<typeof setTimeout> | undefined;

async function fetchAndCache(did: string, instanceUrl: string) {
	try {
		const manifest = await resolveManifest(did, instanceUrl);
		// no-store: this SvelteMap is the cache of record and this fetch only
		// runs on a miss or after a PROFILE_UPDATE invalidation, so bypass the
		// media proxy's max-age=60 or a fresh story lags up to a minute.
		const res = await fetch(proxied(manifest.endpoints.stories), { cache: 'no-store' });
		if (!res.ok) throw new Error('stories fetch failed');
		const body = (await res.json()) as { data: { slides: StorySlide[] } };
		cache.set(did, {
			did,
			slides: body.data.slides ?? [],
			loading: false
		});
	} catch {
		cache.set(did, { did, slides: [], loading: false, error: true });
	} finally {
		inflight.delete(did);
	}
}

// ── Those that only signed-in people get ──

async function loadShown(): Promise<void> {
	asked = true;
	// Without an account there is nothing to ask for.
	if (!auth.identity?.did) return;
	try {
		const { data } = await idpJson<{ data: PersonStories[] }>('/stories/feed');
		shown.clear();
		viewer = auth.identity?.did;
		for (const person of data) shown.set(person.did, person);
	} catch (err) {
		// What is there stays until its links end.
		console.warn('[stories]', err);
	}
	renewInTime();
}

async function loadShownOf(did: string): Promise<void> {
	try {
		const { data } = await idpJson<{ data: PersonStories }>(
			`/stories/of/${encodeURIComponent(did)}`
		);
		if (viewer !== auth.identity?.did) return loadShown();
		if (data.slides.length) shown.set(did, data);
		else shown.delete(did);
		renewInTime();
	} catch (err) {
		console.warn('[stories]', err);
	}
}

function renewInTime() {
	clearTimeout(renewal);
	const ends = [...shown.values()]
		.flatMap((p) => p.slides)
		.flatMap((s) => (s.expires_at ? [Date.parse(s.expires_at)] : []));
	if (!ends.length) return;
	const wait = Math.max(30_000, Math.min(...ends) - AHEAD_MS - Date.now());
	renewal = setTimeout(() => void loadShown(), wait);
}

/** Whether they are someone whose stories `shown` keeps. */
const isKept = (did: string) =>
	did === auth.identity?.did || relations.isFriend(did) || follows.following.has(did);

function refreshShown(did: string) {
	if (!asked || !auth.identity?.did) return;
	if (isKept(did)) void loadShownOf(did);
	else shown.delete(did);
}

/** Loads what the story rings show. */
export async function loadStoryRings(): Promise<void> {
	await Promise.all([loadShown(), ensureFollowGraph()]);
}

// ── Reading ──

const isActive = (s: StorySlide) => Date.now() - Date.parse(s.published_at) < DAY_MS;

function merged(did: string): StorySlide[] {
	if (relations.isCutOff(did)) return [];
	const byId = new Map<string, StorySlide>();
	for (const slide of cache.get(did)?.slides ?? []) byId.set(slide.id, slide);
	// Read first, so that whatever derives from this hears of changes.
	const more = shown.get(did)?.slides ?? [];
	if (viewer === auth.identity?.did) for (const slide of more) byId.set(slide.id, slide);
	return [...byId.values()]
		.filter(isActive)
		.sort((a, b) => Date.parse(a.published_at) - Date.parse(b.published_at));
}

/**
 * Returns the current cached stories bundle. Kicks off a fetch if not cached.
 * Safe inside `$derived`.
 */
export function resolveStories(did: string, instanceUrl?: string): StoryBundle {
	if (!asked && auth.identity?.did) {
		asked = true;
		// Not while something is being derived, which mustn't change any state.
		queueMicrotask(() => void loadShown());
	}
	const cached = cache.get(did);
	if (!cached && instanceUrl && !inflight.has(did)) {
		instanceUrls.set(did, instanceUrl);
		inflight.set(did, fetchAndCache(did, instanceUrl));
	}
	return {
		did,
		slides: merged(did),
		loading: cached ? cached.loading : !!instanceUrl,
		...(cached?.error && { error: true })
	};
}

export function hasStories(did: string): boolean {
	return merged(did).length > 0;
}

/** Whether one of them is only for their close friends, which makes the ring green. */
export function hasCloseFriendStory(did: string): boolean {
	return merged(did).some((s) => s.audience === 'close_friends');
}

/** When they added the last one. */
export function latestStoryAt(did: string): number {
	const slides = merged(did);
	return slides.length ? Date.parse(slides[slides.length - 1].published_at) : 0;
}

/**
 * For `<img>` and `<video>`. A link that ends is signed for the address it has,
 * and is this server's own storage, so it doesn't go through the proxy.
 */
export function storyMedia(slide: { url: string; expires_at?: string | null }): string {
	return slide.expires_at ? slide.url : proxied(slide.url);
}

export function invalidateStories(did: string) {
	cache.delete(did);
	inflight.delete(did);
	refreshShown(did);
	// Re-fetch immediately if we know the instance URL (someone resolved this DID before)
	const url = instanceUrls.get(did);
	if (url) {
		inflight.set(did, fetchAndCache(did, url));
	}
}

// Backend tells us a user's profile/stories hash changed — blow the cache so
// the next render refetches a fresh 24h story bundle.
onWsEvent(WsOp.PROFILE_UPDATE, (raw) => {
	const d = raw as { did?: string };
	if (d?.did) invalidateStories(d.did);
});

// Becoming friends, following and blocks change what there is to see.
onWsEvent(WsOp.FRIEND_REQUEST_UPDATE, (raw) => {
	const { pair, status } = raw as { pair?: { a: string; b: string }; status: string };
	if (!pair || (status !== 'accepted' && status !== 'removed')) return;
	refreshShown(pair.a === auth.identity?.did ? pair.b : pair.a);
});
for (const op of [WsOp.BLOCK_UPDATE, WsOp.FOLLOW_UPDATE]) {
	onWsEvent(op, (raw) => refreshShown((raw as { target: string }).target));
}
onWsEvent(WsOp.BLOCKED_BY_UPDATE, (raw) => refreshShown((raw as { by: string }).by));
onWsEvent(WsOp.READY, () => {
	if (asked) void loadShown();
});

followIds(() => [cache, instanceUrls, shown]);
