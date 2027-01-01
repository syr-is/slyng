import {
	BadRequestException,
	ConflictException,
	ForbiddenException,
	Injectable,
	NotFoundException
} from '@nestjs/common';
import { isSignedBy, randomText } from '@slyng/key-trees';
import { WsOp, type BotKeyView, type EndBotKey, type RegisterBotKey } from '@slyng/types';
import { ChatGateway } from '../gateway/chat.gateway';
import { KeyGrantRepository } from '../grants/grants.repository';
import { GrantsService, type EndOptions } from '../grants/grants.service';
import { IdpAuditService } from '../idp/idp-audit.service';
import { IdpPublicService } from '../idp/idp-public.service';
import { KvService } from '../idp/kv.service';
import { SiteKeyService } from '../idp/site-key.service';
import { BotRepository } from '../integration/integration.repository';
import { NotificationService } from '../notification/notification.service';

const CHALLENGE_S = 10 * 60;

/** Its creator, signed in to the site, or the bot with its token. */
export type KeyActor = { owner: string } | { bot: true };

/**
 * The key a bot signs with as itself. Only the public half ever gets here.
 * https://docs.slyng.gg/specs/bot-grants#a-key-for-the-bot-itself
 */
@Injectable()
export class BotKeyService {
	constructor(
		private readonly kv: KvService,
		private readonly grants: GrantsService,
		private readonly rows: KeyGrantRepository,
		private readonly bots: BotRepository,
		private readonly siteKey: SiteKeyService,
		private readonly profiles: IdpPublicService,
		private readonly notifications: NotificationService,
		private readonly audit: IdpAuditService,
		private readonly gateway: ChatGateway
	) {}

	async get(bot_did: string): Promise<BotKeyView | null> {
		const row = await this.grants.ownKeyOf(bot_did);
		return (
			row && {
				key: row.key,
				grant_id: row.grant_id,
				created_at: row.statement.issued_at,
				last_used_at: row.last_used_at ? new Date(row.last_used_at).toISOString() : null
			}
		);
	}

	/** Goes into the proof, which then can't be one that somebody saw before. */
	async challenge(bot_did: string): Promise<{ challenge: string; site: string }> {
		const challenge = randomText();
		await this.kv.set('bot_key_challenge', challenge, { bot_did }, CHALLENGE_S);
		return { challenge, site: this.siteKey.origin };
	}

	async register(bot_did: string, by: KeyActor, input: RegisterBotKey): Promise<BotKeyView> {
		const { proof, replace, compromised_since } = input;
		const isFor = proof.bot === bot_did && proof.site === this.siteKey.origin;
		if (!isFor || !isSignedBy(proof, proof.key)) {
			throw new BadRequestException("The proof doesn't fit this bot and key");
		}
		if (!(await this.kv.consumeMatching('bot_key_challenge', proof.challenge, { bot_did }))) {
			throw new BadRequestException('That took too long. Start again');
		}
		const own = await this.rows.findMany({ did: bot_did, bot_did });
		// A new ID ended its grant, but the bot still holds the key and nobody else does.
		const before = own.find((row) => row.key === proof.key && row.end_reason === 'moved');
		if (!before && !(await this.grants.isNewKey(proof.key))) {
			throw new ConflictException('This key was used before. Make a new one');
		}
		// A token can be stolen. Then whoever has it must not get to sign as the bot too.
		if ('bot' in by && (replace || own.some((row) => row.end_reason !== 'moved'))) {
			throw new ForbiddenException(
				'This bot had a key before. Its creator can replace it on the page for developers'
			);
		}
		if (await this.grants.ownKeyOf(bot_did)) {
			if (!replace) throw new ConflictException('This bot has a key already');
			await this.end(bot_did, { reason: 'replaced', ...compromised(compromised_since) });
		}
		if (before) await this.rows.freeKey(before.grant_id);
		await this.grants.createBotKey(bot_did, proof.key);
		await this.changed(bot_did, by, proof.key);
		return (await this.get(bot_did)) as BotKeyView;
	}

	/** What people allowed it goes on: those keys are others, and this one can't extend them. */
	async remove(bot_did: string, owner: string, input: EndBotKey): Promise<void> {
		await this.end(bot_did, { reason: 'removed', ...compromised(input.compromised_since) });
		await this.changed(bot_did, { owner }, null);
	}

	private async end(bot_did: string, options: EndOptions): Promise<void> {
		const own = await this.grants.ownKeyOf(bot_did);
		if (!own) throw new NotFoundException('This bot has no key');
		await this.grants.endOne(bot_did, own.grant_id, options);
	}

	/** The creator hears of it, as it may not have been them. */
	private async changed(bot_did: string, by: KeyActor, key: string | null): Promise<void> {
		const bot = await this.bots.findOne({ did: bot_did });
		if (!bot) return;
		void this.audit.record({
			actorDid: 'owner' in by ? by.owner : bot_did,
			action: 'bot_key',
			targetKind: 'identity',
			targetId: bot_did,
			metadata: { key }
		});
		const profile = await this.profiles.getPublicProfile(bot_did).catch(() => null);
		const name = profile?.display_name || profile?.username || 'Your bot';
		this.gateway.emitToUser(bot.owner_id, {
			op: WsOp.INTEGRATIONS_UPDATE,
			d: key ? { new_key_for: name } : {}
		});
		if (!key) return;
		void this.notifications.tell(bot.owner_id, {
			title: `${name} has a new key`,
			body: 'If this was not you, replace it on the page for developers.',
			tag: `bot-key-${bot_did}`,
			url: `/developers/${encodeURIComponent(bot_did)}`
		});
	}
}

const compromised = (since?: string) =>
	since === undefined ? {} : { compromised: { since: new Date(since) } };
