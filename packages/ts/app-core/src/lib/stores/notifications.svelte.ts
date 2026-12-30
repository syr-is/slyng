/**
 * What notifies you, and whether this browser may. Web Push reaches a browser
 * with the app closed; it isn't available in the desktop and phone apps.
 */

import {
	DEFAULT_DM_LEVEL,
	DEFAULT_SERVER_LEVEL,
	WsOp,
	type NotificationLevel,
	type NotificationSettings
} from '@slyng/types';
import { isSameOrigin } from '../host.js';
import { idpJson } from '../idp-fetch.js';
import { onWsEvent } from './ws.svelte';

let settings = $state<NotificationSettings | null>(null);
let onThisDevice = $state(false);

const deviceKey = (did: string) => `slyng:push:${did}`;

export const pushSupported = () =>
	isSameOrigin() &&
	'serviceWorker' in navigator &&
	'PushManager' in window &&
	'Notification' in window;

export function getNotifications() {
	return {
		get previews() {
			return settings?.previews ?? false;
		},
		get onThisDevice() {
			return onThisDevice;
		},
		/** What was picked for this server or channel; undefined if nothing was. */
		chosen: (id: string): NotificationLevel | undefined => settings?.levels[id],
		/** What applies to a server, or to a channel in it. */
		levelFor: (serverId: string, channelId?: string): NotificationLevel =>
			(channelId ? settings?.levels[channelId] : undefined) ??
			settings?.levels[serverId] ??
			DEFAULT_SERVER_LEVEL,
		/** Following a thread means every message, unless its channel is muted. */
		threadLevel: (serverId: string, parentId: string): NotificationLevel =>
			(settings?.levels[parentId] ?? settings?.levels[serverId]) === 'none' ? 'none' : 'all',
		directLevel: (channelId: string): NotificationLevel =>
			settings?.levels[channelId] ?? DEFAULT_DM_LEVEL
	};
}

const put = async (path: string, body: unknown) => {
	settings = await idpJson<NotificationSettings>(`/notifications${path}`, {
		method: 'PUT',
		body: JSON.stringify(body)
	});
};

export const setPreviews = (previews: boolean) => put('/previews', { previews });

/** Null goes back to the default, or to what the server uses. */
export const setLevel = (target: string, level: NotificationLevel | null) =>
	put('/level', { target, level });

/**
 * Load the settings. A device that had notifications on signs up again: they
 * belong to a sign-in, and end with it.
 */
export async function loadNotifications(did: string): Promise<void> {
	settings = await idpJson<NotificationSettings>('/notifications');
	onThisDevice = false;
	if (!pushSupported() || Notification.permission !== 'granted') return;
	if (localStorage.getItem(deviceKey(did)) !== 'on') return;
	await subscribe(settings.push_key);
	onThisDevice = true;
}

/** Ask the browser, then the server. Must follow a click. */
export async function enablePush(did: string): Promise<void> {
	if (!settings) throw new Error('Notifications are still loading');
	const permission = await Notification.requestPermission();
	if (permission !== 'granted') {
		throw new Error('Your browser is blocking notifications. Allow them in its site settings.');
	}
	await subscribe(settings.push_key);
	localStorage.setItem(deviceKey(did), 'on');
	onThisDevice = true;
}

export async function disablePush(did: string): Promise<void> {
	localStorage.removeItem(deviceKey(did));
	onThisDevice = false;
	const worker = await navigator.serviceWorker.ready;
	const subscription = await worker.pushManager.getSubscription();
	if (!subscription) return;
	await subscription.unsubscribe();
	await idpJson('/notifications/push/remove', {
		method: 'POST',
		body: JSON.stringify({ endpoint: subscription.endpoint })
	});
}

async function subscribe(key: string): Promise<void> {
	const worker = await navigator.serviceWorker.ready;
	const options = { userVisibleOnly: true, applicationServerKey: key };
	const subscription = await worker.pushManager.subscribe(options).catch(async (err) => {
		// The server's key changed since this browser subscribed.
		const old = await worker.pushManager.getSubscription();
		if (!old) throw err;
		await old.unsubscribe();
		return worker.pushManager.subscribe(options);
	});
	const { endpoint, keys } = subscription.toJSON();
	await idpJson('/notifications/push', {
		method: 'POST',
		body: JSON.stringify({ endpoint, keys })
	});
}

/** Clicking a notification asks an open window to go there. */
export function onNotificationClick(go: (path: string) => void): () => void {
	if (!pushSupported()) return () => {};
	const listener = ({ data }: MessageEvent) => {
		if (data?.type === 'open' && typeof data.url === 'string') go(data.url);
	};
	navigator.serviceWorker.addEventListener('message', listener);
	return () => navigator.serviceWorker.removeEventListener('message', listener);
}

onWsEvent(WsOp.NOTIFICATION_SETTINGS, (data) => {
	settings = data as NotificationSettings;
});
