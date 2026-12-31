import { SvelteMap } from 'svelte/reactivity';
import { WsOp, type IdentityChanged, type PublicProfileData } from '@slyng/types';
import { idpJson } from '../idp-fetch.js';
import { getAuth } from './auth.svelte';
import { onWsEvent } from './ws.svelte';

const auth = getAuth();
/** An older ID, and the one to use. The same one if this server knows no other. */
const known = new SvelteMap<string, string>();
const asked = new Set<string>();

/**
 * Old messages mention people by the ID they had then, and encrypted ones only
 * the app can read. Asks this server once for each, so it can be used in `$derived`.
 */
export function currentId(did: string): string {
	const { identity } = auth;
	if (identity && did === identity.former_did) return identity.did;
	const found = known.get(did);
	if (found) return found;
	// New ones never change again.
	if (did.startsWith('did:syr:z6Mk') && !asked.has(did)) {
		asked.add(did);
		void idpJson<{ data: PublicProfileData }>(`/public/profile/${encodeURIComponent(did)}`, {
			// A copy from before they moved still has the older one.
			cache: 'no-store'
		})
			.then(({ data }) => known.set(did, data.did ?? did))
			.catch(() => known.set(did, did));
	}
	return did;
}

onWsEvent(WsOp.IDENTITY_CHANGED, (data) => {
	const { from, to } = data as IdentityChanged;
	known.set(from, to);
});
