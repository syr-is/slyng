import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import type { Subscription } from 'rxjs';
import { describeError } from '../common/describe-error';
import { postPublic } from '../common/post-public';
import { privateHostsAllowed } from '../common/public-host';
import { ConnectionsService } from '../grants/connections.service';
import type { ConnectionRow } from '../grants/grants.repository';
import { IdentityAliasRepository } from '../idp/identity-alias.repository';
import { SiteKeyService } from '../idp/site-key.service';
import { ClaimsService } from './claims.service';
import { websiteProblem } from './website-url';
import { WebsiteService } from './website.service';

const WAITS_MS = [0, 10_000, 60_000];
const VALID_SECONDS = 2 * 60;

/** Tells a website that someone ended the connection with it (OpenID Connect Back-Channel Logout). */
@Injectable()
export class LogoutService implements OnModuleInit, OnModuleDestroy {
	private readonly logger = new Logger(LogoutService.name);
	private listening?: Subscription;

	constructor(
		private readonly config: ConfigService,
		private readonly connections: ConnectionsService,
		private readonly websites: WebsiteService,
		private readonly claims: ClaimsService,
		private readonly aliases: IdentityAliasRepository,
		private readonly siteKey: SiteKeyService
	) {}

	onModuleInit(): void {
		this.listening = this.connections.removed.subscribe((row) => {
			if (row.kind === 'website') void this.tell(row);
		});
	}

	onModuleDestroy(): void {
		this.listening?.unsubscribe();
	}

	async tell(row: ConnectionRow, waits = WAITS_MS): Promise<void> {
		// Now, as a deleted account soon has no former ID to make this from.
		const sub = this.claims.subject(row);
		const aud = [row.bot_did, this.aliases.former(row.bot_did)].filter((id) => id !== null);
		const events = { 'http://schemas.openid.net/event/backchannel-logout': {} };
		for (const wait of waits) {
			if (wait) await new Promise((go) => setTimeout(go, wait).unref());
			try {
				const bot = await this.websites.find(row.bot_did);
				const address = bot?.website.backchannel_logout_uri;
				if (!address || websiteProblem(address, this.config, 'logout')) return;
				const iat = Math.floor(Date.now() / 1000);
				const logout_token = await this.siteKey.signJwt('logout+jwt', {
					iss: this.siteKey.origin,
					// Websites from before the bot got a new ID know it by the older one.
					aud: aud.length > 1 ? aud : aud[0],
					iat,
					exp: iat + VALID_SECONDS,
					jti: randomUUID(),
					sub,
					events
				});
				const status = await postPublic(
					new URL(address),
					{ logout_token },
					{ allowPrivate: privateHostsAllowed(this.config) }
				);
				if (status === 200 || status === 204) return;
				this.logger.debug(`A website answered a logout with ${status}`);
				// It understood, and doesn't want it.
				if (status === 400) return;
			} catch (err) {
				this.logger.debug(`A website wasn't told about a logout: ${describeError(err)}`);
			}
		}
	}
}
