/**
 * What notifies you, and whether this device may. Web Push reaches a browser
 * with the app closed. The Android app gets the same messages through another app
 * on the phone (UnifiedPush). The desktop apps and the iPhone app have neither.
 */

import {
	DEFAULT_DM_LEVEL,
	DEFAULT_SERVER_LEVEL,
	WsOp,
	type NotificationLevel,
	type NotificationSettings,
	type PushSubscribe
} from '@slyng/types';
import { isSameOrigin } from '../host.js';
import { idpJson } from '../idp-fetch.js';
import { onWsEvent } from './ws.svelte';

let settings = $state<NotificationSettings | null>(null);
let onThisDevice = $state(false);

/** Another app on the phone that can deliver notifications. */
export interface PushWay {
	id: string;
	name: string;
}

/** What an app does in place of the browser. */
export interface PushDevice {
	/** Who could deliver, who does, and whether the system lets this app notify. */
	ways(): Promise<{ ways: PushWay[]; chosen: string | null; allowed: boolean }>;
	/** Asks the person if it has to. Without `way`, it keeps the one in use or picks one. */
	subscribe(did: string, key: string, way?: string): Promise<PushSubscribe>;
	unsubscribe(did: string): Promise<void>;
	/** The path of the notification that was tapped last, once. */
	opened(): Promise<string | null>;
	listen(on: {
		/** The address changed by itself. */
		changed(did: string, to: PushSubscribe): void;
		/** Nothing is delivered any more. */
		ended(did: string): void;
		opened(): void;
	}): void;
}

let device: PushDevice | null = null;
let ways = $state.raw<PushWay[]>([]);
let way = $state<string | null>(null);
/** Who uses this device, and so whose address is kept on the server. */
let current: string | null = null;
let go: ((path: string) => void) | null = null;

/** For an app that has its own way. Called once, before anything else here. */
export function setPushDevice(own: PushDevice) {
	device = own;
	own.listen({
		changed: (did, to) => {
			if (did !== current) return;
			tellServer(did, to).catch((err) => console.warn('[push]', err));
		},
		ended: (did) => {
			// The next start signs up again, maybe with another app.
			if (did === current) onThisDevice = false;
		},
		opened: () => void followTap()
	});
}

async function followTap() {
	const path = go && (await device?.opened());
	// Another app could have started this one, so only to a page of its own.
	if (path && /^\/(?![\/\\])/.test(path)) go?.(path);
}

/** Asks again which apps could deliver, as one may have been installed. */
export async function lookForWays(): Promise<void> {
	if (!device) return;
	const found = await device.ways();
	ways = found.ways;
	way = found.chosen;
}

const deviceKey = (did: string) => `slyng:push:${did}`;
const addressKey = (did: string) => `slyng:push-address:${did}`;

/** Whether it needs another app on the phone, or Google's services. */
export const pushNeedsWay = () => device !== null;
export const pushSupported = () => device !== null || browserPush();

const browserPush = () =>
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
		/** The apps that could deliver here. Empty in a browser. */
		get ways() {
			return ways;
		},
		get way() {
			return way;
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
	current = did;
	if (!pushSupported() || localStorage.getItem(deviceKey(did)) !== 'on') return;
	if (device) {
		if (!(await device.ways()).allowed) return;
		await tellServer(did, await device.subscribe(did, settings.push_key));
	} else {
		if (Notification.permission !== 'granted') return;
		await subscribe(settings.push_key);
	}
	onThisDevice = true;
}

/** Ask the browser or phone, then the server. Must follow a click. */
export async function enablePush(did: string, by?: string): Promise<void> {
	if (!settings) throw new Error('Notifications are still loading');
	if (device) {
		try {
			await tellServer(did, await device.subscribe(did, settings.push_key, by));
		} finally {
			await lookForWays();
		}
	} else {
		const permission = await Notification.requestPermission();
		if (permission !== 'granted') {
			throw new Error('Your browser is blocking notifications. Allow them in its site settings.');
		}
		await subscribe(settings.push_key);
	}
	localStorage.setItem(deviceKey(did), 'on');
	onThisDevice = true;
}

export async function disablePush(did: string): Promise<void> {
	localStorage.removeItem(deviceKey(did));
	onThisDevice = false;
	if (device) {
		const address = localStorage.getItem(addressKey(did));
		localStorage.removeItem(addressKey(did));
		await device.unsubscribe(did);
		if (address) await forget(address);
		return;
	}
	const worker = await navigator.serviceWorker.ready;
	const subscription = await worker.pushManager.getSubscription();
	if (!subscription) return;
	await subscription.unsubscribe();
	await forget(subscription.endpoint);
}

const forget = (endpoint: string) =>
	idpJson('/notifications/push/remove', { method: 'POST', body: JSON.stringify({ endpoint }) });

/** An app's address can change, and the old one would get everything twice. */
async function tellServer(did: string, to: PushSubscribe): Promise<void> {
	await idpJson('/notifications/push', { method: 'POST', body: JSON.stringify(to) });
	const before = localStorage.getItem(addressKey(did));
	localStorage.setItem(addressKey(did), to.endpoint);
	if (before && before !== to.endpoint) await forget(before);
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

/** Clicking a notification asks an open window to go there, or opens the app. */
export function onNotificationClick(to: (path: string) => void): () => void {
	if (device) {
		go = to;
		// The tap may be what started the app.
		void followTap();
		return () => (go = null);
	}
	if (!browserPush()) return () => {};
	const listener = ({ data }: MessageEvent) => {
		if (data?.type === 'open' && typeof data.url === 'string') to(data.url);
	};
	navigator.serviceWorker.addEventListener('message', listener);
	return () => navigator.serviceWorker.removeEventListener('message', listener);
}

onWsEvent(WsOp.NOTIFICATION_SETTINGS, (data) => {
	settings = data as NotificationSettings;
});
