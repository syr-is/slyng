/**
 * Opens bots' dashboards in a window of their own on a computer, and in a sheet
 * on a phone. `src-tauri/src/dashboard.rs` keeps those apart from the app.
 */

import { invoke } from '@tauri-apps/api/core';
import type { DashboardOpener, DashboardPlace } from '@slyng/app-core/stores/dashboards.svelte';
import { toast } from 'svelte-sonner';

export const openInBrowser = (url: string) => invoke<void>('plugin:opener|open_url', { url });

const placeOf = ({ channelId, dashboard }: DashboardPlace) => ({
	channelId,
	botDid: dashboard.bot_did,
	origin: dashboard.origin
});

export const dashboardOpener: DashboardOpener = {
	show: (place) => invoke<boolean>('dashboard_show', { place: placeOf(place) }),
	async open(url, place) {
		try {
			await invoke<void>('dashboard_open', {
				url,
				place: placeOf(place),
				name: place.dashboard.name,
				dark: document.documentElement.classList.contains('dark')
			});
		} catch {
			// Its ticket is still unused.
			await openInBrowser(url);
			toast.info("Couldn't open it in Slyng, so it's in your browser.");
		}
	},
	openInBrowser
};
