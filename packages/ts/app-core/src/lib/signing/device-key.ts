/**
 * The key this device signs with. It is made in the browser, can't be read out
 * of it, and works until you sign out. Without one the site signs instead, so
 * nothing in here ever stops anybody from writing.
 */

import {
	ACTION_HEADER,
	callToHeader,
	idOf,
	makeAction,
	webCryptoSigner,
	type ActionBody,
	type ActionTarget,
	type Grant,
	type Signed,
	type Signer
} from '@slyng/key-trees';
import { GRANT_ERRORS, type DeviceGrant, type SigningDevice } from '@slyng/types';
import { getHost } from '../host.js';
import { idpJson, RequestError } from '../idp-fetch.js';
import { deviceName } from '../utils/device-name.js';
import { forgetKey, loadKey, saveKey, type SavedKey } from './key-store.js';

/** What is about to be done, in the same words the site uses for it. */
export interface Doing {
	action: string;
	target: ActionTarget;
	body: ActionBody;
}

interface Ready extends SavedKey {
	did: string;
	signer: Signer;
}

const DEVICES = '/connections/devices';
let ready: Ready | null = null;
let me: string | null = null;

/** Several accounts, and in the app several sites, can take turns on one device. */
const slot = (did: string) => `${getHost()} ${did}`;

/** Call once signed in, and again when the account got a new ID. */
export async function startSigning(did: string): Promise<void> {
	me = did;
	if (ready?.did !== did) ready = null;
	if (!globalThis.crypto?.subtle || !globalThis.indexedDB || !navigator.locks) return;
	// Tabs share the key, so only one of them may make it.
	await navigator.locks.request('slyng-signing', async () => {
		const known = await loadKey(slot(did));
		if (known) await use(did, known);
		const devices = await idpJson<SigningDevice[]>(DEVICES);
		if (known && devices.some((d) => d.current && d.grant_id === known.grant_id)) return;
		if (ready?.did === did) ready = null;
		const made = await makeKey();
		await saveKey(slot(did), made);
		await use(did, made);
	});
}

async function use(did: string, saved: SavedKey): Promise<void> {
	const signer = await webCryptoSigner(saved.pair);
	// Someone else may have signed in meanwhile.
	if (me === did) ready = { ...saved, did, signer };
}

async function makeKey(): Promise<SavedKey> {
	const pair = (await crypto.subtle.generateKey('Ed25519', false, [
		'sign',
		'verify'
	])) as CryptoKeyPair;
	const { key } = await webCryptoSigner(pair);
	const body: DeviceGrant = { key, name: deviceName() };
	const { grant } = await idpJson<{ grant: Signed<Grant> }>(DEVICES, {
		method: 'POST',
		body: JSON.stringify(body)
	});
	return {
		pair,
		grant_id: idOf(grant),
		site: grant.host,
		ahead: Date.parse(grant.issued_at) - Date.now()
	};
}

async function headerFor(doing: Doing): Promise<string | null> {
	if (!ready || ready.did !== me) return null;
	const { did, signer, site, grant_id: grant, ahead } = ready;
	try {
		// By the clock of the site, as this one may be wrong.
		const now = new Date(Date.now() + ahead);
		return callToHeader(await makeAction({ did, grant, site, ...doing }, signer, now));
	} catch (err) {
		console.warn('[signing]', err);
		return null;
	}
}

/** Like `idpJson`, with a signature by this device if it can make one. */
export async function signedJson<T>(path: string, init: RequestInit, doing: Doing): Promise<T> {
	const header = await headerFor(doing);
	if (!header) return idpJson<T>(path, init);
	try {
		return await idpJson<T>(path, { ...init, headers: { [ACTION_HEADER]: header } });
	} catch (err) {
		const refused = refusal(err);
		if (!refused) throw err;
		// Nothing was done yet, so it can go out again for the site to sign.
		console.warn('[signing] refused:', refused.code, refused.reason ?? '');
		if (refused.code !== 'action_invalid' || refused.reason === 'no_receipt') renew();
		return idpJson<T>(path, init);
	}
}

/** The grant ended, or the clock was changed. */
function renew(): void {
	const did = me;
	ready = null;
	if (!did) return;
	forgetKey(slot(did))
		.then(() => startSigning(did))
		.catch((err) => console.warn('[signing]', err));
}

function refusal(err: unknown): { code: string; reason?: string } | null {
	const body = err instanceof RequestError ? err.body : null;
	const { code, reason } = (body ?? {}) as { code?: string; reason?: string };
	return code && Object.hasOwn(GRANT_ERRORS, code) ? { code, reason } : null;
}
