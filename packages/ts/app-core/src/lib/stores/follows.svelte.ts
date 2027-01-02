/**
 * Follow state (P8). A reactive per-DID cache of "am I following this identity"
 * plus the follow/unfollow/visibility mutations. Follows are authored on the
 * caller's own instance (same-origin, authed via `idpJson`); the followed
 * identity's home instance is passed as `provider` so the same DID can be
 * followed once per provider (syr's model). The public following list is read
 * through the federation endpoint by the pages that show a "Following" tab.
 */

import { SvelteMap } from 'svelte/reactivity';
import { idpJson } from '../idp-fetch.js';
import { WsOp, type FollowCheckResponse, type FollowUpdate, type OwnedFollow } from '@slyng/types';
import { onWsEvent } from './ws.svelte';
import { followIds } from '../utils/rename-id';

interface Envelope<T> {
	status: string;
	data: T;
}

/** following state per DID (undefined = not yet checked). */
const followState = new SvelteMap<string, boolean>();
const inflight = new Map<string, Promise<boolean>>();
/** Everyone you follow and where their account is. Filled by `ensureFollowGraph`. */
const following = new SvelteMap<string, string | null>();

export function getFollows() {
	return {
		/** Reactive: whether the viewer follows `did` (false until resolved). */
		isFollowing(did: string): boolean {
			return followState.get(did) ?? false;
		},
		/** Reactive: everyone you follow, and where their account is. */
		get following() {
			return following;
		},
		/** Whether we've resolved follow state for this DID yet. */
		checked(did: string): boolean {
			return followState.has(did);
		}
	};
}

/** Resolve + cache follow state for a DID. Deduped across concurrent callers. */
export async function checkFollow(did: string, provider?: string): Promise<boolean> {
	if (followState.has(did)) return followState.get(did) as boolean;
	const existing = inflight.get(did);
	if (existing) return existing;
	const p = (async () => {
		try {
			const qs = new URLSearchParams({ did });
			if (provider) qs.set('provider', provider);
			const { data } = await idpJson<Envelope<FollowCheckResponse>>(
				`/follows/check?${qs.toString()}`
			);
			followState.set(did, data.following);
			return data.following;
		} catch {
			followState.set(did, false);
			return false;
		} finally {
			inflight.delete(did);
		}
	})();
	inflight.set(did, p);
	return p;
}

export async function follow(did: string, provider?: string): Promise<void> {
	await idpJson<Envelope<OwnedFollow>>('/follows', {
		method: 'POST',
		body: JSON.stringify({ followed_did: did, provider_url: provider })
	});
	noteFollow({ target: did, following: true, provider_url: provider });
}

export async function unfollow(did: string, provider?: string): Promise<void> {
	const qs = new URLSearchParams({ followed_did: did });
	if (provider) qs.set('provider_url', provider);
	await idpJson(`/follows?${qs.toString()}`, { method: 'DELETE' });
	noteFollow({ target: did, following: false });
}

/** The viewer's own following list (for a "Following" tab / management UI). */
export async function listFollowing(): Promise<OwnedFollow[]> {
	const { data } = await idpJson<Envelope<OwnedFollow[]>>('/follows');
	return data;
}

// ── Follow graph (fan-out cache) ─────────────────────────────────────
// Cached copy of the viewer's following list, used to fan out interaction
// reads over `{viewer} ∪ {followed}` (syr's consumer model). Loaded once and
// shared across every thread/reaction view; invalidated on follow/unfollow so
// a freshly-followed identity joins the fan-out.
let followGraph: OwnedFollow[] | null = null;
let followGraphInflight: Promise<OwnedFollow[]> | null = null;

/** Load (once) + return the viewer's follow graph. Empty when logged out. */
export async function ensureFollowGraph(): Promise<OwnedFollow[]> {
	if (followGraph) return followGraph;
	if (followGraphInflight) return followGraphInflight;
	followGraphInflight = (async () => {
		try {
			followGraph = await listFollowing();
			following.clear();
			for (const f of followGraph) following.set(f.followed_did, f.followed_provider_url ?? null);
		} catch {
			followGraph = [];
		} finally {
			followGraphInflight = null;
		}
		return followGraph ?? [];
	})();
	return followGraphInflight;
}

function noteFollow({ target, following: now, provider_url }: FollowUpdate): void {
	followState.set(target, now);
	if (now) following.set(target, provider_url ?? following.get(target) ?? null);
	else following.delete(target);
	followGraph = null;
}

// From this tab, another one, or because of a block.
onWsEvent(WsOp.FOLLOW_UPDATE, (data) => noteFollow(data as FollowUpdate));
// Some of those may have been missed.
onWsEvent(WsOp.READY, () => {
	if (!followGraph) return;
	followGraph = null;
	followState.clear();
	void ensureFollowGraph();
});

export async function setFollowVisibility(
	did: string,
	isPublic: boolean,
	provider?: string
): Promise<void> {
	await idpJson('/follows/visibility', {
		method: 'PATCH',
		body: JSON.stringify({
			followed_did: did,
			followed_provider_url: provider ?? null,
			is_public: isPublic
		})
	});
}

followIds(() => [followState, following]);
