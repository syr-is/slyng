import type { Page } from '@playwright/test';
import type { PushMessage } from '@slyng/types';
import { createECDH, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import ece from 'http_ece';

/**
 * Stands in for a browser maker's push server and for one browser using it:
 * takes what Slyng sends, and opens it with the browser's own key.
 */
export async function pushService() {
	const keys = createECDH('prime256v1');
	const p256dh = keys.generateKeys('base64url');
	const auth = randomBytes(16).toString('base64url');
	const received: PushMessage[] = [];
	let status = 201;

	const server = createServer(async (req, res) => {
		const chunks: Buffer[] = [];
		for await (const chunk of req) chunks.push(chunk as Buffer);
		const opened = ece.decrypt(Buffer.concat(chunks), {
			version: 'aes128gcm',
			privateKey: keys,
			authSecret: auth
		});
		received.push(JSON.parse(opened.toString()));
		res.writeHead(status).end();
	});
	await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
	const endpoint = `http://localhost:${(server.address() as AddressInfo).port}/${randomBytes(8).toString('hex')}`;

	return {
		subscription: { endpoint, keys: { p256dh, auth } },
		received,
		/** Answer as if the browser had unsubscribed. */
		gone: () => (status = 410),
		close: () => server.close(),
		/** Make a page's browser subscribe here instead of at Google. */
		async useIn(page: Page) {
			await page.context().grantPermissions(['notifications']);
			await page.addInitScript((subscription) => {
				const fake = { ...subscription, toJSON: () => subscription, unsubscribe: async () => true };
				let current: unknown = null;
				PushManager.prototype.subscribe = async () => (current = fake) as never;
				PushManager.prototype.getSubscription = async () => current as never;
			}, this.subscription);
		}
	};
}
