/**
 * Identity store. Holds DID + syr instance only — profile data is resolved
 * client-side from the user's instance via `profiles.svelte.ts`.
 */

import { WsOp, type IdentityChanged } from '@slyng/types';
import { api, apiReady } from '../api';
import { emitWsEvent, onWsEvent } from './ws.svelte';

export interface AuthIdentity {
	did: string;
	/** The one before it, if this account got a new one. */
	former_did?: string;
	syr_instance_url: string;
	delegate_public_key?: string;
}

let identity = $state<AuthIdentity | null>(null);
let loading = $state(true);
let checked = false;

export function getAuth() {
	return {
		get identity() { return identity; },
		get user() { return identity; }, // back-compat alias
		get loading() { return loading; },
		get authenticated() { return identity !== null; }
	};
}

export async function checkAuth(): Promise<AuthIdentity | null> {
	if (import.meta.env.DEV) console.log('[checkAuth] entry checked=', checked, 'authed=', !!identity?.did);
	if (checked) {
		return identity;
	}

	loading = true;
	try {
		// Wait for the host to wire the api singleton. On web that's after
		// the WASM client has finished initialising (kicked off non-blockingly
		// from `+layout.ts` so SvelteKit can paint chrome immediately); on
		// native it's after the root `load()` calls `setApi(createNativeApi)`
		// synchronously. Without this await the root `/+page.svelte` redirect
		// can race the WASM boot, hit a "client not initialised" throw, and
		// bounce the user to `/login` even though they have a valid session.
		await apiReady;
		// Goes through the registered api singleton — WASM-backed
		// (`@slyng/client`) on web, Tauri-IPC-backed (`createNativeApi`)
		// on native. Both impls source the bearer from their respective
		// session store (localStorage for web, Tauri Store for native);
		// `checkAuth` does not need to know which.
		const data = await api.auth.me();
		if (data?.did && data?.syr_instance_url) {
			identity = {
				did: data.did,
				former_did: data.former_did,
				syr_instance_url: data.syr_instance_url,
				delegate_public_key: data.delegate_public_key
			};
		}
	} catch (err) {
		// 401 / network failure / api not yet wired — leave identity null.
		// Caller decides what to do (typically redirect to /login).
		if (import.meta.env.DEV) console.warn('[checkAuth] failed', err);
	}
	checked = true;
	loading = false;
	if (import.meta.env.DEV) console.log('[checkAuth] exit authed=', !!identity?.did);
	return identity;
}

export function clearAuth() {
	identity = null;
	checked = false;
}

// Signed out from another device. Going through the client's own logout drops
// the stored session, or the login page would try it again.
onWsEvent(WsOp.SESSION_ENDED, async (data) => {
	const { reason } = data as { reason: string };
	clearAuth();
	await api.auth.logout().catch(() => {});
	window.location.href = `/login?error=${encodeURIComponent(reason)}`;
});

onWsEvent(WsOp.IDENTITY_CHANGED, (data) => {
	const { from, to } = data as IdentityChanged;
	if (identity?.did === from) identity = { ...identity, did: to, former_did: from };
});

// It changed while this app was offline.
onWsEvent(WsOp.READY, (data) => {
	const { user_id: to } = data as { user_id?: string };
	if (identity && to && to !== identity.did) {
		emitWsEvent(WsOp.IDENTITY_CHANGED, { from: identity.did, to } satisfies IdentityChanged);
	}
});
