/**
 * What only the desktop app has: a push-to-talk key that works in every app,
 * and updates. On a phone, or in a plain browser, none of it turns on.
 */

import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import type { Update } from '@tauri-apps/plugin-updater';
import { setSystemKeyListener } from '@slyng/app-core/voice/push-to-talk.svelte';
import { keyName } from '@slyng/app-core/voice/talk-key';
import { toast } from 'svelte-sonner';

let update = $state.raw<Update | null>(null);
let version = $state('');
let enabled = $state(false);
let checking = $state(false);
let checked = $state(false);
let asking = $state(false);
let installing = $state(false);
let progress = $state<number | null>(null);

export function getUpdates() {
	return {
		/** False when this build has nowhere to get updates from. */
		get enabled() {
			return enabled;
		},
		get version() {
			return version;
		},
		get next() {
			return update?.version ?? null;
		},
		get checking() {
			return checking;
		},
		get checked() {
			return checked;
		},
		get asking() {
			return asking;
		},
		get installing() {
			return installing;
		},
		/** Percent downloaded, or null while the size isn't known. */
		get progress() {
			return progress;
		}
	};
}

let started = false;

export async function startDesktop() {
	if (started || !('__TAURI_INTERNALS__' in window)) return;
	started = true;
	let features: { system_keys: boolean; updates: boolean };
	try {
		features = await invoke('desktop_features');
	} catch {
		// The phone apps don't have this command.
		return;
	}
	if (features.system_keys) await useSystemKeys();
	if (features.updates) {
		version = await getVersion();
		enabled = true;
		// Being offline at start isn't worth a message.
		await look().catch(() => {});
	}
}

async function useSystemKeys() {
	const keys = await import('@tauri-apps/plugin-global-shortcut');
	// A reload of the page in the middle of a call leaves the key taken.
	await keys.unregisterAll().catch(() => {});
	setSystemKeyListener(async (shortcut, onHeld) => {
		try {
			await keys.register(shortcut, (event) => onHeld(event.state === 'Pressed'));
		} catch (err) {
			const name = keyName(shortcut.replace('Super', 'Meta'));
			toast.error(`Couldn't use ${name} in other apps. It still works while Slyng is in front.`);
			throw err;
		}
		return async () => {
			try {
				await keys.unregister(shortcut);
			} catch {
				toast.error("Couldn't give the push to talk key back. Restart Slyng to free it.");
			}
		};
	});
}

async function look() {
	const { check } = await import('@tauri-apps/plugin-updater');
	const found = await check({ timeout: 30_000 });
	await update?.close();
	update = found;
	checked = true;
	asking = found !== null;
}

export async function checkForUpdates() {
	if (checking || installing) return;
	checking = true;
	try {
		await look();
	} catch {
		toast.error("Couldn't check for updates. Try again later.");
	} finally {
		checking = false;
	}
}

export function dismissUpdate() {
	if (!installing) asking = false;
}

export async function installUpdate() {
	if (!update || installing) return;
	installing = true;
	progress = null;
	let size = 0;
	let received = 0;
	try {
		await update.downloadAndInstall((event) => {
			if (event.event === 'Started') size = event.data.contentLength ?? 0;
			if (event.event !== 'Progress') return;
			received += event.data.chunkLength;
			if (size) progress = Math.min(100, Math.round((received / size) * 100));
		});
		// Windows never gets here: its installer closes the app and reopens it.
		await invoke('restart');
	} catch {
		installing = false;
		toast.error("The update didn't install. You can keep using this version and try again later.");
	}
}
