/** Who signed what, and the devices that sign for you. */

import { WsOp, type SignatureReply, type SigningDevice } from '@slyng/types';
import { idpJson } from '../idp-fetch.js';
import { onWsEvent } from '../stores/ws.svelte';

const part = encodeURIComponent;

export const messageSignature = (channel: string, message: string) =>
	idpJson<SignatureReply>(`/channels/${part(channel)}/messages/${part(message)}/signature`);

export const entrySignature = (server: string, entry: string) =>
	idpJson<SignatureReply>(`/servers/${part(server)}/audit-log/${part(entry)}/signature`);

/** Signs that device out. */
export const endDevice = (grantId: string) =>
	idpJson(`/connections/devices/${part(grantId)}`, { method: 'DELETE' });

/** Kept up to date. Call it while a component is being made. */
export function watchSigningDevices() {
	let list = $state<SigningDevice[] | null>(null);
	let failed = $state(false);
	let latest = 0;

	async function reload() {
		const turn = ++latest;
		try {
			const found = await idpJson<SigningDevice[]>('/connections/devices');
			if (turn !== latest) return;
			list = found;
			failed = false;
		} catch {
			if (turn === latest) failed = true;
		}
	}

	$effect(() => {
		void reload();
		const stop = onWsEvent(WsOp.CONNECTIONS_UPDATE, reload);
		return () => {
			latest++;
			stop();
		};
	});

	return {
		/** Null until it is known. */
		get list() {
			return list;
		},
		get failed() {
			return failed;
		}
	};
}
