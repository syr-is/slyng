import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as webpush from 'web-push';
import type { PushMessage } from '@slyng/types';
import { postPublic } from '../common/post-public';
import { isPublicHost, privateHostsAllowed } from '../common/public-host';
import { IdpCryptoService } from '../idp/idp-crypto.service';
import { KvService } from '../idp/kv.service';
import { seal, unseal } from '../idp/server-secret';
import { PushSubscriptionRepository, type PushSubscriptionRow } from './notification.repository';

const DAY_SECONDS = 24 * 60 * 60;

/**
 * Sends Web Push messages. They travel through the servers of the browser's maker,
 * or through those that someone picked for the Android app with UnifiedPush, and
 * are encrypted for the one device that asked for them.
 */
@Injectable()
export class PushSenderService {
	private readonly logger = new Logger(PushSenderService.name);
	private keys?: Promise<webpush.VapidKeys>;

	constructor(
		private readonly subscriptions: PushSubscriptionRepository,
		private readonly kv: KvService,
		private readonly crypto: IdpCryptoService,
		private readonly config: ConfigService
	) {}

	async publicKey(): Promise<string> {
		return (await this.vapidKeys()).publicKey;
	}

	/**
	 * Whether an address a device gave us looks right. Where its name leads to is
	 * checked each time something is sent, as that can change.
	 */
	allowed(endpoint: string): boolean {
		const url = new URL(endpoint);
		const allowPrivate = privateHostsAllowed(this.config);
		return (
			(url.protocol === 'https:' || (allowPrivate && url.protocol === 'http:')) &&
			isPublicHost(url.hostname.replace(/^\[|\]$/g, ''), allowPrivate)
		);
	}

	async send(to: PushSubscriptionRow, message: PushMessage): Promise<void> {
		try {
			const { headers, body } = webpush.generateRequestDetails(
				{ endpoint: to.endpoint, keys: { p256dh: to.p256dh, auth: to.auth } },
				JSON.stringify(message),
				{
					vapidDetails: { subject: this.subject(), ...(await this.vapidKeys()) },
					TTL: DAY_SECONDS,
					urgency: 'high'
				}
			);
			const status = await postPublic(new URL(to.endpoint), body as Buffer, {
				allowPrivate: privateHostsAllowed(this.config),
				headers: headers as Record<string, string>
			});
			// Gone for good, or made for a key this server no longer has.
			if ([403, 404, 410].includes(status)) await this.subscriptions.delete(to.id);
			else if (status < 200 || status >= 300) {
				this.logger.warn(`Push refused by ${this.host(to)}: ${status}`);
			}
		} catch (err) {
			this.logger.warn(`Push failed to ${this.host(to)}: ${(err as Error).message}`);
		}
	}

	private host(to: PushSubscriptionRow): string {
		return new URL(to.endpoint).host;
	}

	/** Push services want to know who is sending. */
	private subject(): string {
		const url = new URL(this.config.get('PUBLIC_URL', 'http://localhost:5174'));
		return url.protocol === 'https:' ? url.origin : `mailto:admin@${url.hostname}`;
	}

	/** Made once and kept, or every browser would have to ask again. */
	private vapidKeys(): Promise<webpush.VapidKeys> {
		this.keys ??= this.loadKeys().catch((err) => {
			this.keys = undefined;
			throw err;
		});
		return this.keys;
	}

	private async loadKeys(): Promise<webpush.VapidKeys> {
		const secret = this.crypto.serverSecret();
		const saved = await this.kv.get<{ publicKey: string; sealed: string }>('push', 'vapid');
		if (saved) {
			try {
				const privateKey = unseal(secret, 'vapid', saved.sealed).toString();
				return { publicKey: saved.publicKey, privateKey };
			} catch {
				this.logger.warn('PLATFORM_DELEGATE_SECRET changed: making new push keys');
			}
		}
		const keys = webpush.generateVAPIDKeys();
		await this.kv.set('push', 'vapid', {
			publicKey: keys.publicKey,
			sealed: seal(secret, 'vapid', Buffer.from(keys.privateKey))
		});
		return keys;
	}
}
