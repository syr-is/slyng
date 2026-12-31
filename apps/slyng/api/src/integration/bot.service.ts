import {
	ConflictException,
	ForbiddenException,
	Injectable,
	NotFoundException
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
	BOTS_PER_PERSON,
	stringToRecordId,
	WsOp,
	type BotView,
	type CreateBot,
	type UpdateBot
} from '@slyng/types';
import { AccountDeletionService } from '../account-deletion/account-deletion.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { MemberAccessService } from '../auth/member-access.service';
import { UserRepository } from '../auth/user.repository';
import { newToken } from '../common/access-token';
import { ChatGateway } from '../gateway/chat.gateway';
import { AccountService } from '../idp/account.service';
import { IdpAuditService } from '../idp/idp-audit.service';
import { IdpPublicService } from '../idp/idp-public.service';
import { ProfileService } from '../idp/profile.service';
import { ServerMemberRepository, ServerRepository } from '../server/server.repository';
import { ServerService } from '../server/server.service';
import { BotRepository, BotTokenRepository, type BotRow } from './integration.repository';

@Injectable()
export class BotService {
	constructor(
		private readonly config: ConfigService,
		private readonly bots: BotRepository,
		private readonly tokens: BotTokenRepository,
		private readonly users: UserRepository,
		private readonly servers: ServerRepository,
		private readonly members: ServerMemberRepository,
		private readonly accounts: AccountService,
		private readonly profiles: ProfileService,
		private readonly publicProfiles: IdpPublicService,
		private readonly deletion: AccountDeletionService,
		private readonly serverService: ServerService,
		private readonly access: MemberAccessService,
		private readonly audit: AuditLogService,
		private readonly accountAudit: IdpAuditService,
		private readonly gateway: ChatGateway
	) {}

	async list(owner: string): Promise<BotView[]> {
		const rows = await this.bots.findMany(
			{ owner_id: owner },
			{ sort: { field: 'created_at', order: 'asc' } }
		);
		return Promise.all(rows.map((row) => this.view(row)));
	}

	async create(owner: string, input: CreateBot): Promise<{ bot: BotView; token: string }> {
		if ((await this.bots.count({ owner_id: owner })) >= BOTS_PER_PERSON) {
			throw new ConflictException(`You can have up to ${BOTS_PER_PERSON} bots`);
		}
		const did = await this.accounts.createBotAccount(input.username, input.display_name);
		const now = new Date();
		await this.users.create({
			did,
			syr_instance_url: this.config.get('PUBLIC_URL', 'http://localhost:5174'),
			// A bot only sees servers, so it would never read these.
			allow_dms: 'closed',
			allow_friend_requests: 'closed',
			created_at: now,
			updated_at: now
		});
		const { token, token_hash } = newToken();
		const row = await this.bots.create({ did, owner_id: owner, created_at: now });
		await this.tokens.create({ bot_did: did, name: 'First token', token_hash, created_at: now });
		this.changed(owner, 'bot_create', did);
		return { bot: await this.view(row), token };
	}

	async update(owner: string, did: string, input: UpdateBot): Promise<BotView> {
		const bot = await this.mine(owner, did);
		await this.profiles.updateProfile(did, input);
		this.changed(owner);
		return this.view(bot);
	}

	/** The old token stops working, and whatever is connected with it is cut off. */
	async renewToken(owner: string, did: string): Promise<{ token: string }> {
		const bot = await this.mine(owner, did);
		const { token, token_hash } = newToken();
		await this.tokens.deleteWhere({ bot_did: bot.did });
		await this.tokens.create({
			bot_did: bot.did,
			name: 'New token',
			token_hash,
			created_at: new Date()
		});
		this.gateway.endSessions(did, 'This bot has a new token.');
		this.changed(owner, 'bot_token', did);
		return { token };
	}

	async delete(owner: string, did: string): Promise<void> {
		await this.mine(owner, did);
		await this.deletion.deleteBot(did);
		this.changed(owner, 'bot_delete', did);
	}

	/** Only its owner adds a bot, and only where they manage the server. */
	async addToServer(owner: string, did: string, serverId: string): Promise<BotView> {
		const bot = await this.mine(owner, did);
		if (await this.access.isBanned(did, serverId)) {
			throw new ForbiddenException('This bot is banned from the server');
		}
		if (await this.access.isMember(did, serverId)) {
			throw new ConflictException('This bot is already there');
		}
		await this.serverService.addMember(stringToRecordId.decode(serverId), did);
		void this.audit.record({
			serverId,
			actorId: owner,
			action: 'bot_add',
			targetKind: 'member',
			targetId: did,
			targetUserId: did
		});
		this.changed(owner);
		return this.view(bot);
	}

	private async mine(owner: string, did: string): Promise<BotRow> {
		const bot = await this.bots.findOne({ did, owner_id: owner });
		if (!bot) throw new NotFoundException('Bot not found');
		return bot;
	}

	private async view(bot: BotRow): Promise<BotView> {
		const [profile, memberships] = await Promise.all([
			this.publicProfiles.getPublicProfile(bot.did),
			this.members.findMany({ user_id: bot.did })
		]);
		const servers = await this.servers.findByIds(memberships.map((m) => m.server_id));
		return {
			did: bot.did,
			username: profile.username ?? '',
			display_name: profile.display_name ?? '',
			avatar_url: profile.avatar_url ?? null,
			servers: servers.map((s) => ({ id: stringToRecordId.encode(s.id), name: s.name }))
		};
	}

	private changed(
		owner: string,
		action?: 'bot_create' | 'bot_token' | 'bot_delete',
		did?: string
	): void {
		this.gateway.emitToUser(owner, { op: WsOp.INTEGRATIONS_UPDATE, d: {} });
		if (action) {
			void this.accountAudit.record({
				actorDid: owner,
				action,
				targetKind: 'identity',
				targetId: did
			});
		}
	}
}
