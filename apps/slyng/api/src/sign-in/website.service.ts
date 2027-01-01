import {
	BadRequestException,
	ConflictException,
	Injectable,
	NotFoundException
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { WEBSITE_SECRETS, WsOp, type BotWebsite, type BotWebsiteView } from '@slyng/types';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { hashToken, newToken } from '../common/access-token';
import { ChatGateway } from '../gateway/chat.gateway';
import { IdentityAliasRepository } from '../idp/identity-alias.repository';
import { IdpAuditService } from '../idp/idp-audit.service';
import { BotRepository, type BotRow } from '../integration/integration.repository';
import { websiteProblem } from './website-url';

export type BotWithWebsite = BotRow & { website: BotWebsite };

/** The website of a bot: its addresses and secrets. */
@Injectable()
export class WebsiteService {
	constructor(
		private readonly config: ConfigService,
		private readonly bots: BotRepository,
		private readonly aliases: IdentityAliasRepository,
		private readonly audit: IdpAuditService,
		private readonly gateway: ChatGateway
	) {}

	async view(owner: string, did: string): Promise<BotWebsiteView> {
		return toView(await this.mine(owner, did));
	}

	async save(owner: string, did: string, website: BotWebsite): Promise<BotWebsiteView> {
		const bot = await this.mine(owner, did);
		const { redirect_uris, backchannel_logout_uri } = website;
		const problem =
			redirect_uris.map((uri) => websiteProblem(uri, this.config, 'redirect')).find(Boolean) ??
			(backchannel_logout_uri && websiteProblem(backchannel_logout_uri, this.config, 'logout'));
		if (problem) throw new BadRequestException(problem);
		const saved = await this.bots.merge(bot.id, {
			website,
			// A secret that isn't kept anymore shouldn't come back to life later.
			...(website.client_type === 'public' ? { website_secrets: null } : {})
		});
		this.changed(owner, did);
		return toView(saved);
	}

	/** Nobody can sign in to it anymore, and what it got stops working. */
	async remove(owner: string, did: string): Promise<BotWebsiteView> {
		const bot = await this.mine(owner, did);
		const saved = await this.bots.merge(bot.id, { website: null, website_secrets: null });
		this.changed(owner, did);
		return toView(saved);
	}

	async addSecret(owner: string, did: string): Promise<{ secret: string }> {
		const bot = await this.mine(owner, did);
		if (bot.website?.client_type !== 'confidential') {
			throw new BadRequestException('Only a website with a server of its own has a secret');
		}
		const secrets = bot.website_secrets ?? [];
		if (secrets.length >= WEBSITE_SECRETS) {
			throw new ConflictException(`A website can have up to ${WEBSITE_SECRETS} secrets`);
		}
		const { token, token_hash } = newToken();
		const added = { id: randomUUID(), hash: token_hash, created_at: new Date() };
		await this.bots.merge(bot.id, { website_secrets: [...secrets, added] });
		this.changed(owner, did);
		return { secret: token };
	}

	async removeSecret(owner: string, did: string, id: string): Promise<BotWebsiteView> {
		const bot = await this.mine(owner, did);
		const secrets = bot.website_secrets ?? [];
		if (!secrets.some((s) => s.id === id)) throw new NotFoundException('Secret not found');
		const saved = await this.bots.merge(bot.id, {
			website_secrets: secrets.filter((s) => s.id !== id)
		});
		this.changed(owner, did);
		return toView(saved);
	}

	/** By its client ID, which may be the one the bot had before. */
	async find(clientId: string): Promise<BotWithWebsite | null> {
		const bot = await this.bots.findOne({ did: this.aliases.current(clientId) });
		return bot?.website ? (bot as BotWithWebsite) : null;
	}

	/** Without a secret it has to be a website that can't have one. */
	isReally(bot: BotWithWebsite, secret: string | null): boolean {
		if (bot.website.client_type === 'public') return secret === null;
		if (!secret) return false;
		const given = Buffer.from(hashToken(secret));
		return (bot.website_secrets ?? []).some(({ hash }) => {
			const kept = Buffer.from(hash);
			return kept.length === given.length && timingSafeEqual(kept, given);
		});
	}

	private async mine(owner: string, did: string): Promise<BotRow> {
		const bot = await this.bots.findOne({ did, owner_id: owner });
		if (!bot) throw new NotFoundException('Bot not found');
		return bot;
	}

	private changed(owner: string, did: string): void {
		this.gateway.emitToUser(owner, { op: WsOp.INTEGRATIONS_UPDATE, d: {} });
		void this.audit.record({
			actorDid: owner,
			action: 'bot_website',
			targetKind: 'identity',
			targetId: did
		});
	}
}

const toView = (bot: BotRow): BotWebsiteView => ({
	website: bot.website ?? null,
	secrets: (bot.website_secrets ?? []).map(({ id, created_at }) => ({
		id,
		created_at: new Date(created_at).toISOString()
	}))
});
