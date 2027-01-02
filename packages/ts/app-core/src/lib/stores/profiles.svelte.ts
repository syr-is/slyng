/**
 * Profile resolver — fetches user profiles directly from their syr instance.
 *
 * Slyng stores no profile data. For any DID we know the syr_instance_url,
 * we resolve profile fields by hitting the instance's manifest then its
 * `profile` endpoint. SvelteMap (not a $state record) is used for the cache
 * so dynamic-key access is properly reactive.
 */

import { SvelteMap } from 'svelte/reactivity';
import { WEBHOOK_SENDER, WsOp, type RemoteRootResponse, type WebhookView } from '@slyng/types';
import { onWsEvent, send } from './ws.svelte';
import { proxied } from '../utils/proxy';
import { idpFetch, idpJson } from '../idp-fetch';
import { followIds } from '../utils/rename-id';

export interface Profile {
	did: string;
	instance_url: string;
	username?: string;
	display_name?: string;
	bio?: string;
	avatar_url?: string;
	banner_url?: string;
	web_profile_url?: string;
	/** Run by a program: a bot, or a webhook, which has no account at all. */
	automated?: 'bot' | 'webhook';
	/** The name of the sandbox, if it is a bot for trying things out. */
	sandbox?: string;
	loading: boolean;
	error?: boolean;
	/** Their home server answers, and says there is no such account. */
	gone?: boolean;
}

class AccountGone extends Error {}

interface Manifest {
	endpoints: {
		profile: string;
		stories: string;
		posts: string;
		public_following: string;
		public_emojis: string;
		public_gifs: string;
		/** Root-key rotation chain (P12). Absent on un-rotated / older peers. */
		rotations?: string;
		[key: string]: string | undefined;
	};
	web_profile?: string;
}

const cache = new SvelteMap<string, Profile>();
const manifestCache = new Map<string, Manifest>();
const inflight = new Map<string, Promise<void>>();
/** Those we couldn't look up, and where. They are tried again. */
const failed = new Map<string, string>();

function instanceHost(url: string): string {
	try { return new URL(url).host; } catch { return url; }
}

export function getProfile(did: string): Profile | undefined {
	return cache.get(did);
}

async function fetchManifest(did: string, instanceUrl: string): Promise<Manifest> {
	const key = `${instanceUrl}::${did}`;
	const cached = manifestCache.get(key);
	if (cached) return cached;

	const base = instanceUrl.replace(/\/+$/, '');
	const manifestUrl = `${base}/.well-known/syr/${encodeURIComponent(did)}`;
	// Go through slyng's proxy so the remote instance doesn't log the viewer's IP
	const res = await fetch(proxied(manifestUrl), {
		headers: { Accept: 'application/json' }
	});
	if (res.status === 404) throw new AccountGone();
	if (!res.ok) throw new Error('manifest fetch failed');
	const manifest = (await res.json()) as Manifest;
	manifestCache.set(key, manifest);
	return manifest;
}

/**
 * Exposed for stores (stories, posts, emojis) that need to resolve an
 * endpoint URL before calling it.
 */
export async function resolveManifest(did: string, instanceUrl: string): Promise<Manifest> {
	return fetchManifest(did, instanceUrl);
}

const rotationCache = new SvelteMap<string, RemoteRootResponse | null>();

/**
 * Resolve a REMOTE identity's slyng-VERIFIED current root key (P12), as a syr
 * client. The browser must never fetch the remote host's rotation chain and
 * trust its advertised `current_root` — a malicious host could dictate the
 * root. Instead we ask slyng's OWN backend (`/api/identity/remote-root`), which
 * fetches the remote `rotations` endpoint server-side and re-verifies the chain
 * (`verifyRotationChain`) before answering. The returned `current_root` is thus
 * always slyng-verified; `rotation_seq` is 0 for an un-rotated / unreachable
 * peer (backend fell back to the genesis key). A PUBLISHED chain that fails
 * verification is a HARD failure server-side: the backend returns a non-OK
 * response (never a genesis downgrade), which we map to `null` here — so a
 * tampered/forked chain leaves the caller with no verified root, never a false
 * "verified" badge.
 *
 * Verifying remote signed content or a remote root signature MUST resolve the
 * key through here, never the genesis key parsed from the DID.
 */
export async function resolveRemoteRoot(
	did: string,
	instanceUrl: string
): Promise<RemoteRootResponse | null> {
	const key = `${instanceUrl}::${did}`;
	if (rotationCache.has(key)) return rotationCache.get(key) ?? null;

	let result: RemoteRootResponse | null = null;
	try {
		// `/identity/remote-root` is authenticated — `@SkipServerAccess()` without
		// `@Public()`, and the handler calls `requireDid(req)`. A bare fetch
		// carries only the cookie, which a cross-site native webview will not
		// send once the cookie is SameSite=Lax; `idpFetch` adds the Bearer that
		// the native and WASM clients authenticate with everywhere else.
		//
		// It fails silently if it regresses: the catch below caches `null`, so
		// P12 root-key verification simply stops resolving with no error surfaced.
		const res = await idpFetch(
			`/identity/remote-root?did=${encodeURIComponent(did)}&instance=${encodeURIComponent(instanceUrl)}`,
			{ headers: { Accept: 'application/json' } }
		);
		if (res.ok) {
			const body = (await res.json()) as { data?: RemoteRootResponse };
			result = body.data ?? null;
		}
	} catch {
		result = null;
	}
	rotationCache.set(key, result);
	return result;
}

/** A webhook belongs to a channel here, not to an identity somewhere. */
async function fetchWebhook(id: string) {
	const base = { did: id, instance_url: '', automated: 'webhook' as const, loading: false };
	try {
		const { name, avatar_url } = await idpJson<Pick<WebhookView, 'name' | 'avatar_url'>>(
			`/webhooks/${encodeURIComponent(id)}/profile`
		);
		cache.set(id, { ...base, display_name: name, avatar_url: avatar_url ?? undefined });
	} catch {
		cache.set(id, { ...base, display_name: 'Webhook', error: true });
	} finally {
		inflight.delete(id);
	}
}

async function fetchAndCache(did: string, instanceUrl: string) {
	try {
		const manifest = await fetchManifest(did, instanceUrl);

		// `no-store`: this fetch only ever runs on a cache miss or after
		// invalidateProfile() (i.e. a PROFILE_UPDATE told us the profile
		// changed). The SvelteMap above is the real cache; the media proxy
		// stamps `Cache-Control: max-age=60` on every response, so without
		// this a post-invalidation re-fetch would serve the stale profile
		// JSON (old avatar_url/?v=) for up to a minute and the UI wouldn't
		// reflect the edit until the HTTP cache expired.
		const profileRes = await fetch(proxied(manifest.endpoints.profile), { cache: 'no-store' });
		if (profileRes.status === 404) throw new AccountGone();
		if (!profileRes.ok) throw new Error('profile fetch failed');
		const body = (await profileRes.json()) as {
			data: {
				username?: string;
				display_name?: string;
				bio?: string;
				avatar_url?: string;
				banner_url?: string;
				bot?: boolean;
				sandbox?: string;
			};
		};

		cache.set(did, {
			did,
			instance_url: instanceUrl,
			username: body.data.username,
			display_name: body.data.display_name,
			bio: body.data.bio,
			avatar_url: body.data.avatar_url,
			banner_url: body.data.banner_url,
			web_profile_url: manifest.web_profile,
			automated: body.data.bot ? 'bot' : undefined,
			sandbox: body.data.sandbox,
			loading: false
		});
	} catch (err) {
		const gone = err instanceof AccountGone;
		cache.set(did, { did, instance_url: instanceUrl, loading: false, error: true, gone });
		if (!gone) {
			failed.set(did, instanceUrl);
			retryLater();
		}
	} finally {
		inflight.delete(did);
	}
}

const RETRY_MS = 5_000;
const MAX_RETRY_MS = 5 * 60_000;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryWait = RETRY_MS;

function retryLater() {
	retryTimer ??= setTimeout(retryFailed, retryWait);
}

/** What is shown until then stays, also if it doesn't work this time either. */
function retryFailed() {
	clearTimeout(retryTimer);
	retryTimer = undefined;
	if (!failed.size) return;
	retryWait = Math.min(retryWait * 2, MAX_RETRY_MS);
	const again = [...failed];
	failed.clear();
	for (const [did, instanceUrl] of again) {
		if (!inflight.has(did)) inflight.set(did, fetchAndCache(did, instanceUrl));
	}
	void Promise.all(again.map(([did]) => inflight.get(did))).then(() => {
		if (!failed.size) retryWait = RETRY_MS;
	});
}

/** The connection is back, or someone looks at the app again. */
function retryNow() {
	if (!failed.size) return;
	retryWait = RETRY_MS;
	retryFailed();
}

/**
 * Look up profile. Kicks off a background fetch if not cached.
 * Safe to call inside `$derived(...)` — all state mutations happen async
 * (in a microtask), never synchronously during the derived expression.
 */
export function resolveProfile(did: string, instanceUrl?: string): Profile {
	const cached = cache.get(did);
	if (cached) return cached;

	if (did.startsWith(WEBHOOK_SENDER)) {
		if (!inflight.has(did)) inflight.set(did, fetchWebhook(did));
		return { did, instance_url: '', automated: 'webhook', loading: true };
	}

	if (instanceUrl && !inflight.has(did)) {
		inflight.set(did, fetchAndCache(did, instanceUrl));
	}

	return { did, instance_url: instanceUrl ?? '', loading: !!instanceUrl };
}

/** The same for code that needs the name right away, and can't show it later. */
export async function loadProfile(did: string, instanceUrl: string): Promise<Profile> {
	resolveProfile(did, instanceUrl);
	await inflight.get(did);
	return resolveProfile(did, instanceUrl);
}

export function getProfileFor(did: string, instanceUrl?: string): Profile {
	return resolveProfile(did, instanceUrl);
}

export function displayName(profile: Profile | undefined, fallbackDid: string): string {
	if (!profile) return fallbackDid.slice(0, 12);
	if (profile.gone) return 'Deleted account';
	return profile.display_name || profile.username || fallbackDid.slice(0, 12);
}

export function federatedHandle(profile: Profile | undefined, fallbackDid: string): string {
	if (!profile) return fallbackDid.slice(0, 16);
	if (profile.gone) return 'Deleted account';
	const name = profile.username ?? fallbackDid.slice(0, 12);
	const host = profile.instance_url ? instanceHost(profile.instance_url) : '';
	return host ? `${name}@${host}` : name;
}

/**
 * Drop a DID from caches so the next resolveProfile call re-fetches from the
 * user's syr instance. Called when the backend notifies us of a hash change.
 */
export function invalidateProfile(did: string) {
	cache.delete(did);
	inflight.delete(did);
	failed.delete(did);
	// Also blow the manifest + rotation-chain cache entries for this DID
	for (const key of manifestCache.keys()) {
		if (key.endsWith(`::${did}`)) manifestCache.delete(key);
	}
	for (const key of rotationCache.keys()) {
		if (key.endsWith(`::${did}`)) rotationCache.delete(key);
	}
}

// ── Federated watcher wiring ──

/**
 * Tell the slyng backend to watch these DIDs' hash endpoints on their
 * respective syr instances. Backend polls periodically and notifies via
 * PROFILE_UPDATE when anything changes.
 */
export function watchProfiles(profiles: { did: string; instance_url: string }[]) {
	if (!profiles.length) return;
	send({ op: WsOp.WATCH_PROFILES, d: { profiles } });
}

export function unwatchProfiles(dids: string[]) {
	if (!dids.length) return;
	send({ op: WsOp.UNWATCH_PROFILES, d: { dids } });
}

onWsEvent(WsOp.PROFILE_UPDATE, (raw) => {
	const d = raw as { did?: string };
	if (d?.did) invalidateProfile(d.did);
});

// After sleeping, a computer is often online only a moment after the app is.
onWsEvent(WsOp.READY, retryNow);
if (typeof window !== 'undefined') {
	window.addEventListener('online', retryNow);
	document.addEventListener('visibilitychange', () => document.hidden || retryNow());
}

followIds(() => [cache]);
