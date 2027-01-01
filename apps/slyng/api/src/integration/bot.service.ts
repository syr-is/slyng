import {
	BadRequestException,
	ConflictException,
	ForbiddenException,
	Injectable,
	NotFoundException
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
	ALL_PERMISSIONS,
	BOTS_PER_PERSON,
	Permissions,
	TOKENS_PER_BOT,
	stringToRecordId,
	WsOp,
	type BotCommandView,
	type BotInstallView,
	type BotServerView,
	type BotTokenView,
	type BotView,
	type CreateBot,
	type ListedBotView,
	type UpdateBot
} from '@slyng/types';
import { AccountDeletionService } from '../account-deletion/account-deletion.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { MemberAccessService } from '../auth/member-access.service';
import { UserRepository } from '../auth/user.repository';
import { newToken } from '../common/access-token';
import type { PaginationOptions } from '../common/pagination';
import { dashboardProblem } from '../dashboard/dashboard-url';
import { ChatGateway } from '../gateway/chat.gateway';
import { AccountService } from '../idp/account.service';
import { IdpAuditService } from '../idp/idp-audit.service';
import { IdpPublicService } from '../idp/idp-public.service';
import { InstanceAdminService } from '../idp/instance-admin.service';
import { ProfileService } from '../idp/profile.service';
import { MemberService } from '../member/member.service';
import { RoleService } from '../role/role.service';
import { ServerMemberRepository, ServerRepository } from '../server/server.repository';
import { ServerService } from '../server/server.service';
import {
	BotCommandRepository,
	BotRepository,
	BotTokenRepository,
	type BotRow,
	type BotTokenRow
} from './integration.repository';

@Injectable()
export class BotService {
	constructor(
		private readonly config: ConfigService,
		private readonly bots: BotRepository,
		private readonly tokens: BotTokenRepository,
		private readonly commands: BotCommandRepository,
		private readonly users: UserRepository,
		private readonly servers: ServerRepository,
		private readonly members: ServerMemberRepository,
		private readonly accounts: AccountService,
		private readonly profiles: ProfileService,
		private readonly publicProfiles: IdpPublicService,
		private readonly deletion: AccountDeletionService,
		private readonly serverService: ServerService,
		private readonly memberService: MemberService,
		private readonly roles: RoleService,
		private readonly access: MemberAccessService,
		private readonly audit: AuditLogService,
		private readonly accountAudit: IdpAuditService,
		private readonly admins: InstanceAdminService,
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
			allow_dms: 'open',
			allow_friend_requests: 'closed',
			created_at: now,
			updated_at: now
		});
		const { token, token_hash } = newToken();
		let row: BotRow;
		try {
			row = await this.bots.create({ did, owner_id: owner, created_at: now });
			await this.tokens.create({ bot_did: did, name: 'First token', token_hash, created_at: now });
		} catch (err) {
			// Otherwise its username stays taken by a bot nobody can use.
			await this.deletion.deleteBot(did);
			throw err;
		}
		this.changed(owner, 'bot_create', did);
		return { bot: await this.view(row), token };
	}

	async update(owner: string, did: string, input: UpdateBot): Promise<BotView> {
		let bot = await this.mine(owner, did);
		const { is_public, listed, install_permissions, description, dashboard, ...profile } = input;
		const problem = dashboard && dashboardProblem(dashboard.url, this.config);
		if (problem) throw new BadRequestException(problem);
		const before = await this.view(bot);
		const isPublic = is_public ?? before.is_public;
		// Taking the link away takes it off the list too.
		const isListed = isPublic && (listed ?? before.listed);
		if (listed && !isPublic) throw new BadRequestException('Only public bots can be on the list');
		if (listed && before.list_blocked) {
			throw new ForbiddenException('An admin of this site took the bot off the list');
		}
		if (isListed && !(description ?? before.description)) {
			throw new BadRequestException('A bot on the list needs a description');
		}
		if (description !== undefined || Object.values(profile).some((v) => v !== undefined)) {
			await this.profiles.updateProfile(did, { ...profile, bio: description });
		}
		bot = await this.bots.merge(bot.id, {
			is_public: isPublic,
			listed: isListed,
			...(isListed
				? {
						name: profile.display_name ?? before.display_name,
						description: description ?? before.description
					}
				: {}),
			...(install_permissions === undefined ? {} : { install_permissions }),
			...(dashboard === undefined ? {} : { dashboard })
		});
		if (dashboard === undefined) this.changed(owner);
		else {
			this.changed(owner, 'bot_dashboard', did);
			// Whoever has it on their screen, or a channel for it.
			this.gateway.emitToEveryone({ op: WsOp.DASHBOARD_UPDATE, d: { bot_did: did } });
		}
		if (before.listed || isListed) this.listChanged();
		return this.view(bot);
	}

	/** The site's list. What admins took off it is only for them to see. */
	async listed(
		viewer: string,
		blocked: boolean,
		page: PaginationOptions
	): Promise<{ items: ListedBotView[]; total: number }> {
		if (blocked) await this.assertAdmin(viewer);
		const { items, total } = await this.bots.findListed(blocked, page);
		return {
			total,
			items: await Promise.all(
				items.map(async (bot) => {
					const [profile, owner] = await Promise.all([
						this.publicProfiles.getPublicProfile(bot.did),
						this.users.findOne({ did: bot.owner_id })
					]);
					return {
						did: bot.did,
						name: profile.display_name ?? '',
						description: profile.bio ?? '',
						avatar_url: profile.avatar_url ?? null,
						owner_did: bot.owner_id,
						owner_instance_url: owner?.syr_instance_url,
						server_count: bot.server_count
					};
				})
			)
		};
	}

	/** An admin takes a bot off the list, or lets its owner put it back. */
	async setListBlocked(admin: string, did: string, blocked: boolean): Promise<void> {
		await this.assertAdmin(admin);
		const bot = await this.bots.findOne({ did });
		if (!bot || (blocked ? !bot.listed : !bot.list_blocked)) {
			throw new NotFoundException('Bot not found');
		}
		await this.bots.merge(bot.id, { listed: false, list_blocked: blocked });
		void this.accountAudit.record({
			actorDid: admin,
			action: blocked ? 'bot_unlist' : 'bot_list_allow',
			targetKind: 'identity',
			targetId: did
		});
		this.changed(bot.owner_id);
		this.listChanged();
	}

	private async assertAdmin(did: string): Promise<void> {
		if (!(await this.admins.isAdmin(did))) throw new ForbiddenException('Instance admin only');
	}

	private listChanged(): void {
		this.gateway.emitToEveryone({ op: WsOp.BOT_LIST_UPDATE, d: {} });
	}

	async listTokens(owner: string, did: string): Promise<BotTokenView[]> {
		await this.mine(owner, did);
		const rows = await this.tokens.findMany(
			{ bot_did: did },
			{ sort: { field: 'created_at', order: 'asc' } }
		);
		return rows.map((row) => this.tokenView(row));
	}

	async createToken(
		owner: string,
		did: string,
		name: string
	): Promise<{ info: BotTokenView; token: string }> {
		await this.mine(owner, did);
		if ((await this.tokens.count({ bot_did: did })) >= TOKENS_PER_BOT) {
			throw new ConflictException(`A bot can have up to ${TOKENS_PER_BOT} tokens`);
		}
		const { token, token_hash } = newToken();
		const row = await this.tokens.create({
			bot_did: did,
			name,
			token_hash,
			created_at: new Date()
		});
		this.changed(owner, 'bot_token', did);
		return { info: this.tokenView(row), token };
	}

	/** Whatever is connected with it is cut off. The bot's other tokens go on working. */
	async revokeToken(owner: string, did: string, tokenId: string): Promise<void> {
		await this.mine(owner, did);
		const rows = await this.tokens.findMany({ bot_did: did });
		const row = rows.find((r) => stringToRecordId.encode(r.id) === tokenId);
		if (!row) throw new NotFoundException('Token not found');
		await this.tokens.delete(row.id);
		await this.gateway.endBotToken(did, tokenId, 'This token was revoked.');
		this.changed(owner, 'bot_token', did);
	}

	async listCommands(
		owner: string,
		did: string,
		page: PaginationOptions
	): Promise<{ items: BotCommandView[]; total: number }> {
		await this.mine(owner, did);
		const { items, total } = await this.commands.findPage(
			{ bot_did: did },
			{
				limit: page.limit,
				offset: page.offset,
				sort: { field: 'name', order: page.order },
				search: page.q ? { fields: ['name', 'description'], query: page.q } : undefined
			}
		);
		const servers = await this.servers.findByIds(items.flatMap((c) => c.server_id ?? []));
		const names = new Map(servers.map((s) => [stringToRecordId.encode(s.id), s.name]));
		return {
			total,
			items: items.map((c) => {
				const server_id = c.server_id ? stringToRecordId.encode(c.server_id) : undefined;
				return {
					id: stringToRecordId.encode(c.id),
					name: c.name,
					description: c.description,
					options: c.options,
					required_permissions: c.required_permissions ?? undefined,
					bot_permissions: c.bot_permissions ?? undefined,
					direct_messages: c.direct_messages,
					server_id,
					server_name: server_id && names.get(server_id)
				};
			})
		};
	}

	async listServers(
		owner: string,
		did: string,
		page: PaginationOptions
	): Promise<{ items: BotServerView[]; total: number }> {
		await this.mine(owner, did);
		const memberships = await this.members.findMany({ user_id: did });
		const joined = new Map(
			memberships.map((m) => [stringToRecordId.encode(m.server_id), m.joined_at])
		);
		const servers = await this.servers.findByIds(memberships.map((m) => m.server_id));
		const wanted = page.q?.trim().toLowerCase() ?? '';
		const direction = page.order === 'desc' ? -1 : 1;
		const found = servers
			.filter((s) => s.name.toLowerCase().includes(wanted))
			.sort((a, b) => direction * a.name.localeCompare(b.name));
		const offset = Math.max(0, page.offset ?? 0);
		const limit = Math.min(Math.max(1, page.limit ?? 50), 200);
		return {
			total: found.length,
			items: found.slice(offset, offset + limit).map((s) => {
				const id = stringToRecordId.encode(s.id);
				return {
					id,
					name: s.name,
					icon_url: s.icon_url ?? null,
					joined_at: new Date(joined.get(id) as Date).toISOString()
				};
			})
		};
	}

	/** Its owner needs no say in the server for this: the bot leaves, like anyone can. */
	async leaveServer(owner: string, did: string, serverId: string): Promise<void> {
		await this.mine(owner, did);
		if (!(await this.access.isMember(did, serverId))) {
			throw new NotFoundException('This bot is not in that server');
		}
		await this.memberService.leave(serverId, did);
		this.changed(owner);
	}

	async delete(owner: string, did: string): Promise<void> {
		const { listed } = await this.mine(owner, did);
		await this.deletion.deleteBot(did);
		this.changed(owner, 'bot_delete', did);
		if (listed) this.listChanged();
	}

	async installView(actor: string, did: string): Promise<BotInstallView> {
		const bot = await this.installable(actor, did);
		const [profile, commands, mine, its] = await Promise.all([
			this.publicProfiles.getPublicProfile(did),
			// Those for one server only aren't anybody else's business.
			this.commands.findMany({ bot_did: did, server_id: undefined }, { sort: { field: 'name' } }),
			this.members.findMany({ user_id: actor }),
			this.members.findMany({ user_id: did })
		]);
		const installed = new Set(its.map((m) => stringToRecordId.encode(m.server_id)));
		const servers = await this.servers.findByIds(mine.map((m) => m.server_id));
		const choices = await Promise.all(
			servers.map(async (server) => {
				const id = stringToRecordId.encode(server.id);
				if (!(await this.roles.hasPermission(actor, id, Permissions.MANAGE_SERVER))) return [];
				return {
					id,
					name: server.name,
					icon_url: server.icon_url ?? null,
					grantable: (await this.grantable(actor, id)).toString(),
					everyone: await this.roles.everyonePermissions(id),
					installed: installed.has(id)
				};
			})
		);
		return {
			did,
			username: profile.username ?? '',
			display_name: profile.display_name ?? '',
			description: profile.bio ?? '',
			avatar_url: profile.avatar_url ?? null,
			permissions: bot.install_permissions ?? '0',
			commands: commands.flatMap(({ name, bot_permissions }) =>
				bot_permissions ? [{ name, bot_permissions }] : []
			),
			servers: choices.flat().sort((a, b) => a.name.localeCompare(b.name))
		};
	}

	/**
	 * The route has checked that `actor` manages the server. `permissions` go
	 * into one new role, below every other, or nothing happens at all.
	 */
	async addToServer(
		actor: string,
		did: string,
		serverId: string,
		permissions: bigint
	): Promise<void> {
		const bot = await this.installable(actor, did);
		if (permissions & ~(await this.grantable(actor, serverId))) {
			throw new ForbiddenException('You can only give a bot permissions you can give a role');
		}
		if (await this.access.isBanned(did, serverId)) {
			throw new ForbiddenException('This bot is banned from the server');
		}
		if (await this.access.isMember(did, serverId)) {
			throw new ConflictException('This bot is already there');
		}
		await this.serverService.addMember(stringToRecordId.decode(serverId), did);
		this.gateway.emitToServer(serverId, { op: WsOp.COMMANDS_UPDATE, d: { server_id: serverId } });
		void this.audit.record({
			serverId,
			actorId: actor,
			action: 'bot_add',
			targetKind: 'member',
			targetId: did,
			targetUserId: did,
			metadata: { permissions: permissions.toString() }
		});
		if (permissions) {
			const { display_name } = await this.publicProfiles.getPublicProfile(did);
			const role = await this.roles.create(serverId, actor, {
				name: display_name || 'Bot',
				permissions_allow: permissions.toString()
			});
			await this.roles.assignToMember(serverId, did, stringToRecordId.encode(role.id), actor);
		}
		this.changed(bot.owner_id);
	}

	/**
	 * What `actor` may put in a role there. A new role sits just above
	 * @everyone, so someone without a role of their own can't outrank it.
	 */
	private async grantable(actor: string, serverId: string): Promise<bigint> {
		if (await this.roles.isOwner(actor, serverId)) return ALL_PERMISSIONS;
		if ((await this.roles.highestRolePosition(actor, serverId)) < 1) return 0n;
		return this.roles.computePermissions(actor, serverId);
	}

	/** A private bot looks to others as if it didn't exist. */
	private async installable(actor: string, did: string): Promise<BotRow> {
		const bot = await this.bots.findOne({ did });
		if (!bot || (!bot.is_public && bot.owner_id !== actor)) {
			throw new NotFoundException("This bot is private or doesn't exist");
		}
		return bot;
	}

	private async mine(owner: string, did: string): Promise<BotRow> {
		const bot = await this.bots.findOne({ did, owner_id: owner });
		if (!bot) throw new NotFoundException('Bot not found');
		return bot;
	}

	private async view(bot: BotRow): Promise<BotView> {
		const [profile, server_count] = await Promise.all([
			this.publicProfiles.getPublicProfile(bot.did),
			this.members.count({ user_id: bot.did })
		]);
		return {
			did: bot.did,
			username: profile.username ?? '',
			display_name: profile.display_name ?? '',
			description: profile.bio ?? '',
			avatar_url: profile.avatar_url ?? null,
			is_public: !!bot.is_public,
			listed: !!bot.listed,
			list_blocked: !!bot.list_blocked,
			install_permissions: bot.install_permissions ?? '0',
			dashboard: bot.dashboard ?? null,
			server_count
		};
	}

	private tokenView(row: BotTokenRow): BotTokenView {
		return {
			id: stringToRecordId.encode(row.id),
			name: row.name,
			created_at: new Date(row.created_at).toISOString(),
			last_used_at: row.last_used_at ? new Date(row.last_used_at).toISOString() : null
		};
	}

	private changed(
		owner: string,
		action?: 'bot_create' | 'bot_token' | 'bot_dashboard' | 'bot_delete',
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
