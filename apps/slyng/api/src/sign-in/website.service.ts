import {
	BadRequestException,
	ConflictException,
	Injectable,
	NotFoundException
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { WEBSITE_SECRETS, type BotWebsite, type BotWebsiteView } from '@slyng/types';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { hashToken, newToken } from '../common/access-token';
import { isOff } from '../bot-access/bot-access.service';
import { BotNewsService } from '../bot-access/bot-news.service';
import { IdentityAliasRepository } from '../idp/identity-alias.repository';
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
		private readonly news: BotNewsService
	) {}

	async view(did: string): Promise<BotWebsiteView> {
		return this.toView(await this.bot(did));
	}

	/** Throws what is wrong with it for this bot. */
	check(bot: BotRow, website: BotWebsite): void {
		const { redirect_uris, backchannel_logout_uri, client_type } = website;
		const own = bot.production_did ? 'websites' : client_type === 'public' ? 'programs' : 'nothing';
		const problem =
			redirect_uris.map((uri) => websiteProblem(uri, this.config, 'redirect', own)).find(Boolean) ??
			(backchannel_logout_uri && websiteProblem(backchannel_logout_uri, this.config, 'logout'));
		if (problem) throw new BadRequestException(problem);
	}

	async save(actor: string, did: string, website: BotWebsite): Promise<BotWebsiteView> {
		const bot = await this.bot(did);
		this.check(bot, website);
		const saved = await this.bots.merge(bot.id, {
			website,
			// A secret that isn't kept anymore shouldn't come back to life later.
			...(website.client_type === 'public' ? { website_secrets: null } : {})
		});
		await this.changed(actor, bot, 'Addresses');
		return this.toView(saved);
	}

	/** Nobody can sign in to it anymore, and what it got stops working. */
	async remove(actor: string, did: string): Promise<BotWebsiteView> {
		const bot = await this.bot(did);
		const saved = await this.bots.merge(bot.id, { website: null, website_secrets: null });
		await this.changed(actor, bot, 'Removed the website');
		return this.toView(saved);
	}

	async addSecret(actor: string, did: string): Promise<{ secret: string }> {
		const bot = await this.bot(did);
		if (bot.website?.client_type !== 'confidential') {
			throw new BadRequestException('Only a website with a server of its own has a secret');
		}
		const secrets = bot.website_secrets ?? [];
		if (secrets.length >= WEBSITE_SECRETS) {
			throw new ConflictException(`A website can have up to ${WEBSITE_SECRETS} secrets`);
		}
		const { token, token_hash } = newToken();
		const added = {
			id: randomUUID(),
			hash: token_hash,
			made_by: actor,
			created_at: new Date()
		};
		await this.bots.merge(bot.id, { website_secrets: [...secrets, added] });
		await this.changed(actor, bot, 'Made a secret');
		return { secret: token };
	}

	async removeSecret(actor: string, did: string, id: string): Promise<BotWebsiteView> {
		const bot = await this.bot(did);
		const secrets = bot.website_secrets ?? [];
		if (!secrets.some((s) => s.id === id)) throw new NotFoundException('Secret not found');
		const saved = await this.bots.merge(bot.id, {
			website_secrets: secrets.filter((s) => s.id !== id)
		});
		await this.changed(actor, bot, 'Ended a secret');
		return this.toView(saved);
	}

	/** By its client ID, which may be the one the bot had before. */
	async find(clientId: string): Promise<BotWithWebsite | null> {
		const bot = await this.bots.findOne({ did: this.aliases.current(clientId) });
		return bot?.website && !isOff(bot) ? (bot as BotWithWebsite) : null;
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

	private async bot(did: string): Promise<BotRow> {
		const bot = await this.bots.findOne({ did });
		if (!bot) throw new NotFoundException('Bot not found');
		return bot;
	}

	private changed(actor: string, bot: BotRow, details: string): Promise<void> {
		return this.news.about(bot, { by: actor, action: 'bot_website', details });
	}

	private async toView(bot: BotRow): Promise<BotWebsiteView> {
		return {
			website: bot.website ?? null,
			secrets: await Promise.all(
				(bot.website_secrets ?? []).map(async ({ id, created_at, made_by }) => ({
					id,
					created_at: new Date(created_at).toISOString(),
					...(made_by && (await this.news.madeBy(made_by, bot)))
				}))
			)
		};
	}
}
