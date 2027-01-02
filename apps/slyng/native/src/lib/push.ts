/**
 * Notifications of the Android app, through UnifiedPush. `src-tauri/src/push.rs`
 * passes this on to the phone, which shows them even with the app closed.
 */

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { PushDevice } from '@slyng/app-core/stores/notifications.svelte';
import type { PushSubscribe } from '@slyng/types';

type Happened =
	| { kind: 'changed'; account: string; address: PushSubscribe }
	| { kind: 'ended'; account: string }
	| { kind: 'opened' };

/** What the phone says when it refuses is written for the person. */
const ask = <T>(command: string, args?: Record<string, unknown>) =>
	invoke<T>(command, args).catch((err) => {
		throw err instanceof Error ? err : new Error(String(err));
	});

export const isAndroid = () => /\bAndroid\b/.test(navigator.userAgent);

export const androidPush: PushDevice = {
	ways: () => ask('push_ways'),
	subscribe: (account, key, way) => ask('push_enable', { account, key, way }),
	unsubscribe: (account) => ask('push_disable', { account }),
	opened: async () => (await ask<{ url?: string | null }>('push_opened')).url ?? null,
	listen: (on) =>
		void listen<Happened>('push', ({ payload }) => {
			if (payload.kind === 'changed') on.changed(payload.account, payload.address);
			else if (payload.kind === 'ended') on.ended(payload.account);
			else on.opened();
		})
};
