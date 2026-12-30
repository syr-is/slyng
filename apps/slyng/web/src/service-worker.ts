/// <reference types="@sveltejs/kit" />
/// <reference lib="webworker" />
import type { PushMessage } from '@slyng/types';

/** Shows notifications while the app is closed. It caches nothing. */
const worker = self as unknown as ServiceWorkerGlobalScope;

const windows = () => worker.clients.matchAll({ type: 'window', includeUncontrolled: true });

worker.addEventListener('install', () => void worker.skipWaiting());
worker.addEventListener('activate', (event) => event.waitUntil(worker.clients.claim()));

worker.addEventListener('push', (event) => {
	const message = event.data?.json() as PushMessage | undefined;
	if (!message) return;
	event.waitUntil(
		(async () => {
			// Already looking at the app: its own badges are enough.
			if ((await windows()).some((w) => w.focused)) return;
			await worker.registration.showNotification(message.title, {
				body: message.body,
				tag: message.tag,
				icon: '/icon-192.png',
				data: { url: message.url }
			});
		})()
	);
});

worker.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const { url } = event.notification.data as { url: string };
	event.waitUntil(
		(async () => {
			const [open] = await windows();
			if (!open) return void (await worker.clients.openWindow(url));
			await open.focus();
			open.postMessage({ type: 'open', url });
		})()
	);
});
