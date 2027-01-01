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
	BOT_ACTIONS,
	BOTS_PER_PERSON,
	BOTS_PER_TEAM,
	mayWithBot,
	mayWithTeam,
	SANDBOXES_PER_BOT,
	TOKEN_PREFIXES,
	type BotKind,
	type SandboxView,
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
import { BotAccessService, isOff, type BotAccess } from '../bot-access/bot-access.service';
import { BotTeamRepository } from '../bot-access/bot-access.repository';
import { BotNewsService } from '../bot-access/bot-news.service';
import { BotLeaversService } from '../bot-team/bot-leavers.service';
import { BotTeamService } from '../bot-team/bot-team.service';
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
import type { RecordId } from 'surrealdb';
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
		private readonly gateway: ChatGateway,
		private readonly botAccess: BotAccessService,
		private readonly teamRows: BotTeamRepository,
		private readonly teams: BotTeamService,
		private readonly leavers: BotLeaversService,
		private readonly news: BotNewsService
	) {}

	/** Their own and those of their teams, each with its sandboxes. */
	async list(actor: string): Promise<BotView[]> {
		const rows = await this.botAccess.botsOf(actor);
		const views = await Promise.all(rows.map((row) => this.viewFor(actor, row)));
		return views.filter((view) => view !== null);
	}

	async get(actor: string, did: string): Promise<BotView> {
		const view = await this.viewFor(actor, await this.bot(did));
		if (!view) throw new NotFoundException('Bot not found');
		return view;
	}

	async create(
		actor: string,
		{ username, display_name, team_id }: CreateBot
	): Promise<{ bot: BotView; token: string }> {
		const team = team_id ? await this.roomInTeam(actor, team_id) : null;
		if (!team) await this.assertRoomFor(actor);
		const did = await this.newAccount(username, display_name);
		const now = new Date();
		const { token, token_hash } = newToken(TOKEN_PREFIXES.production);
		let row: BotRow;
		try {
			row = await this.bots.create({ did, owner_id: actor, created_by: actor, created_at: now });
			if (team) await this.assign(row, team);
			await this.tokens.create({
				bot_did: did,
				name: 'First token',
				token_hash,
				made_by: actor,
				created_at: now
			});
		} catch (err) {
			// Otherwise its username stays taken by a bot nobody can use.
			await this.deletion.deleteBot(did);
			throw err;
		}
		row = await this.bot(did);
		await this.news.about(row, { by: actor, action: 'bot_create' });
		return { bot: await this.get(actor, did), token };
	}

	/** The account behind a bot, or a sandbox of one. */
	async newAccount(username: string, display_name: string): Promise<string> {
		const did = await this.accounts.createBotAccount(username, display_name);
		const now = new Date();
		await this.users.create({
			did,
			syr_instance_url: this.config.get('PUBLIC_URL', 'http://localhost:5174'),
			allow_dms: 'open',
			allow_friend_requests: 'closed',
			created_at: now,
			updated_at: now
		});
		return did;
	}

	// ── Whose it is ─────────────────────────────────────────────────────

	/** Into a team of theirs, or out of a team to themselves. Its sandboxes come along. */
	async move(actor: string, did: string, teamId: string | null): Promise<BotView> {
		const bot = await this.bot(did);
		const before = await this.botAccess.audience(bot);
		if (teamId) {
			const team = await this.roomInTeam(actor, teamId);
			if (String(bot.team_id) === String(team)) {
				throw new ConflictException('It belongs to this team already');
			}
			await this.assign(bot, team);
		} else {
			if (!bot.team_id) throw new ConflictException('It belongs to you already');
			await this.assertRoomFor(actor);
			if (!(await this.bots.assign(bot, { owner_id: actor, team_id: null })))
				throw this.changedNow();
		}
		// Written down only now that others can see them too.
		if (bot.owner_id) {
			const family = [bot, ...(await this.bots.findMany({ production_did: did }))];
			await this.bots.nameMakers(
				family.map((one) => one.did),
				bot.owner_id
			);
		}
		const moved = await this.bot(did);
		await this.leavers.clearUp(moved);
		const to = teamId ? (await this.teamRows.findById(teamId))?.name : 'one person';
		const news = { by: actor, action: 'bot_move' as const, details: `To ${to}` };
		// Both the team it left and the one it went to have it in their list.
		if (bot.team_id) this.news.record(bot.team_id, { ...news, target: did });
		if (moved.team_id) this.news.record(moved.team_id, { ...news, target: did });
		await this.news.about(moved, { by: actor }, [
			...before,
			...(await this.botAccess.audience(moved))
		]);
		if (moved.listed) this.listChanged();
		return this.get(actor, did);
	}

	private async assign(bot: BotRow, team: RecordId): Promise<void> {
		if (!(await this.bots.assign(bot, { owner_id: null, team_id: team }))) throw this.changedNow();
	}
	private changedNow(): ConflictException {
		return new ConflictException('Something changed just now. Look again and retry.');
	}

	private async assertRoomFor(owner_id: string): Promise<void> {
		if ((await this.bots.count({ owner_id })) >= BOTS_PER_PERSON) {
			throw new ConflictException(`You can have up to ${BOTS_PER_PERSON} bots`);
		}
	}

	/** The team, if this person may add a bot to it. */
	private async roomInTeam(actor: string, teamId: string): Promise<RecordId> {
		const team_id = stringToRecordId.decode(teamId);
		const member = await this.botAccess.memberOf(team_id, actor);
		if (!member) throw new NotFoundException('Team not found');
		if (!mayWithTeam(member.role, 'add_bot') || (member.role !== 'owner' && member.bots)) {
			throw new ForbiddenException('Only admins who manage all bots of the team can add one');
		}
		if ((await this.bots.count({ team_id })) >= BOTS_PER_TEAM) {
			throw new ConflictException(`A team can have up to ${BOTS_PER_TEAM} bots`);
		}
		return team_id;
	}

	// ── Settings ────────────────────────────────────────────────────────

	checkDashboard(bot: BotRow, dashboard: UpdateBot['dashboard']): void {
		const problem = dashboard && dashboardProblem(dashboard.url, this.config, !!bot.production_did);
		if (problem) throw new BadRequestException(problem);
	}

	async update(actor: string, did: string, input: UpdateBot): Promise<BotView> {
		let bot = await this.bot(did);
		const { is_public, listed, install_permissions, description, dashboard, ...profile } = input;
		if (bot.production_did && (is_public || listed)) {
			throw new BadRequestException("A sandbox can't be public. Only its makers can add it");
		}
		this.checkDashboard(bot, dashboard);
		const before = this.settingsOf(bot, await this.publicProfiles.getPublicProfile(did));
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
		const changes = Object.keys(input).join(', ').replaceAll('_', ' ');
		await this.news.about(bot, {
			by: actor,
			action: dashboard === undefined ? 'bot_update' : 'bot_dashboard',
			details: changes
		});
		if (dashboard !== undefined) {
			// Whoever has it on their screen, or a channel for it.
			this.gateway.emitToEveryone({ op: WsOp.DASHBOARD_UPDATE, d: { bot_did: did } });
		}
		if (before.listed || isListed) this.listChanged();
		return this.get(actor, did);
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
					const [profile, owner, team] = await Promise.all([
						this.publicProfiles.getPublicProfile(bot.did),
						bot.owner_id ? this.users.findOne({ did: bot.owner_id }) : null,
						bot.team_id ? this.teamRows.findById(bot.team_id) : null
					]);
					return {
						did: bot.did,
						name: profile.display_name ?? '',
						description: profile.bio ?? '',
						avatar_url: profile.avatar_url ?? null,
						// Apps from before teams show whoever this is. Members stay private.
						owner_did: bot.owner_id ?? bot.did,
						...(team && { team_name: team.name }),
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
		await this.news.about(bot, { by: admin });
		this.listChanged();
	}

	private async assertAdmin(did: string): Promise<void> {
		if (!(await this.admins.isAdmin(did))) throw new ForbiddenException('Instance admin only');
	}

	private listChanged(): void {
		this.gateway.emitToEveryone({ op: WsOp.BOT_LIST_UPDATE, d: {} });
	}

	async listTokens(did: string): Promise<BotTokenView[]> {
		const bot = await this.bot(did);
		const rows = (
			await this.tokens.findMany({ bot_did: did }, { sort: { field: 'created_at', order: 'asc' } })
		).filter((row) => !row.ends_at || new Date(row.ends_at) > new Date());
		return Promise.all(rows.map((row) => this.tokenView(row, bot)));
	}

	async createToken(
		actor: string,
		did: string,
		name: string
	): Promise<{ info: BotTokenView; token: string }> {
		const bot = await this.bot(did);
		// Those that were replaced go by themselves.
		const lasting = (await this.tokens.findMany({ bot_did: did })).filter((row) => !row.ends_at);
		if (lasting.length >= TOKENS_PER_BOT) {
			throw new ConflictException(`A bot can have up to ${TOKENS_PER_BOT} tokens`);
		}
		const made = await this.makeToken(actor, bot, name);
		await this.news.about(bot, { by: actor, action: 'bot_token', details: `Made ${name}` });
		return made;
	}

	/** A new one of the same name. The one before goes on for a while, to swap them in peace. */
	async replaceToken(
		actor: string,
		did: string,
		tokenId: string,
		overlapHours: number
	): Promise<{ info: BotTokenView; token: string }> {
		const bot = await this.bot(did);
		const old = await this.token(did, tokenId);
		if (overlapHours && (await this.tokens.count({ bot_did: did })) >= 3 * TOKENS_PER_BOT) {
			throw new ConflictException('Too many replaced tokens still work. Revoke some of them first');
		}
		const ends = new Date(Date.now() + overlapHours * 3_600_000);
		if (old.ends_at || !(await this.tokens.endAt(old.id, ends))) {
			throw new ConflictException('This token was replaced already');
		}
		if (!overlapHours) {
			await this.tokens.delete(old.id);
			await this.gateway.endBotToken(did, tokenId, 'This token was replaced.');
		}
		const made = await this.makeToken(actor, bot, old.name);
		await this.news.about(bot, {
			by: actor,
			action: 'bot_token',
			details: `Replaced ${old.name}${overlapHours ? `, the old one works for ${overlapHours} h` : ''}`
		});
		return made;
	}

	private async makeToken(
		actor: string,
		bot: BotRow,
		name: string
	): Promise<{ info: BotTokenView; token: string }> {
		const { token, token_hash } = newToken(TOKEN_PREFIXES[kindOf(bot)]);
		const row = await this.tokens.create({
			bot_did: bot.did,
			name,
			token_hash,
			made_by: actor,
			created_at: new Date()
		});
		return { info: await this.tokenView(row, bot), token };
	}

	/** Whatever is connected with it is cut off. The bot's other tokens go on working. */
	async revokeToken(actor: string, did: string, tokenId: string): Promise<void> {
		const bot = await this.bot(did);
		const row = await this.token(did, tokenId);
		await this.tokens.delete(row.id);
		await this.gateway.endBotToken(did, tokenId, 'This token was revoked.');
		await this.news.about(bot, { by: actor, action: 'bot_token', details: `Revoked ${row.name}` });
	}

	private async token(did: string, tokenId: string): Promise<BotTokenRow> {
		const rows = await this.tokens.findMany({ bot_did: did });
		const row = rows.find((r) => stringToRecordId.encode(r.id) === tokenId);
		if (!row) throw new NotFoundException('Token not found');
		return row;
	}

	async listCommands(
		did: string,
		page: PaginationOptions
	): Promise<{ items: BotCommandView[]; total: number }> {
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
		did: string,
		page: PaginationOptions
	): Promise<{ items: BotServerView[]; total: number }> {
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
					joined_at: new Date(joined.get(id) as Date).toISOString(),
					...(s.sandbox_did === did && { test: true })
				};
			})
		};
	}

	/** Its owner needs no say in the server for this: the bot leaves, like anyone can. */
	async leaveServer(actor: string, did: string, serverId: string): Promise<void> {
		const bot = await this.bot(did);
		if (!(await this.access.isMember(did, serverId))) {
			throw new NotFoundException('This bot is not in that server');
		}
		const server = await this.servers.findById(serverId);
		await this.memberService.leave(serverId, did);
		await this.news.about(bot, {
			by: actor,
			action: 'bot_server_leave',
			details: server?.name
		});
	}

	async delete(actor: string, did: string): Promise<void> {
		const bot = await this.bot(did);
		const audience = await this.botAccess.audience(bot);
		const { name } = await this.news.person(did);
		await this.deletion.deleteBot(did);
		const production = bot.production_did ? await this.bot(bot.production_did) : null;
		if (production) {
			const details = bot.sandbox_name;
			await this.news.about(production, { by: actor, action: 'bot_sandbox_delete', details });
		} else {
			this.news.record(bot.team_id, {
				by: actor,
				action: 'bot_delete',
				target: did,
				details: name
			});
		}
		this.news.refresh([...audience, actor]);
		if (bot.listed) this.listChanged();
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
				if (bot.production_did && server.owner_id !== actor) return [];
				if (server.sandbox_did && server.sandbox_did !== did) return [];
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
			maker: await this.makerOf(bot),
			sandbox: bot.sandbox_name ?? null,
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
		const server = await this.servers.findById(serverId);
		if (bot.production_did && server?.owner_id !== actor) {
			throw new ForbiddenException('A sandbox can only be added to servers you own');
		}
		if (server?.sandbox_did && server.sandbox_did !== did) {
			throw new ForbiddenException('Other bots cannot be added to a test server');
		}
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
		await this.news.about(bot, { by: actor });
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
		if (!bot || (!bot.is_public && !(await this.botAccess.may(actor, bot, 'write')))) {
			throw new NotFoundException("This bot is private or doesn't exist");
		}
		return bot;
	}

	private async bot(did: string): Promise<BotRow> {
		const bot = await this.bots.findOne({ did });
		if (!bot) throw new NotFoundException('Bot not found');
		return bot;
	}

	/** Who stands behind a bot, for people who decide about it. */
	private async makerOf(bot: BotRow): Promise<BotInstallView['maker']> {
		const maker = await this.news.makerOf(bot);
		const { team } = await this.news.ownerOf(bot);
		const shown = team?.show_members ? await this.teams.everyoneIn(team.id) : [];
		const people = await Promise.all(shown.map((did) => this.news.person(did)));
		return maker ? { ...maker, members: people.map((person) => person.name) } : undefined;
	}

	/** How many the site allows for each bot. */
	get sandboxLimit(): number {
		const set = Number(this.config.get('SLYNG_SANDBOXES_PER_BOT') || SANDBOXES_PER_BOT);
		return Number.isInteger(set) && set >= 0 ? set : SANDBOXES_PER_BOT;
	}

	private async viewFor(actor: string, bot: BotRow): Promise<BotView | null> {
		const access = await this.botAccess.with(actor, bot);
		return access && this.view(access);
	}

	private settingsOf(bot: BotRow, profile: PublicProfile) {
		return {
			username: profile.username ?? '',
			display_name: profile.display_name ?? '',
			description: profile.bio ?? '',
			avatar_url: profile.avatar_url ?? null,
			is_public: !!bot.is_public,
			listed: !!bot.listed,
			list_blocked: !!bot.list_blocked,
			install_permissions: bot.install_permissions ?? '0',
			dashboard: bot.dashboard ?? null
		};
	}

	private async view({ bot, production, kind, role }: BotAccess): Promise<BotView> {
		const [profile, server_count, team, its, sandboxes] = await Promise.all([
			this.publicProfiles.getPublicProfile(bot.did),
			this.members.count({ user_id: bot.did }),
			production.team_id ? this.teamRows.findById(production.team_id) : null,
			bot === production ? null : this.publicProfiles.getPublicProfile(production.did),
			this.bots.findMany(
				{ production_did: production.did },
				{ sort: { field: 'created_at', order: 'asc' } }
			)
		]);
		return {
			did: bot.did,
			...this.settingsOf(bot, profile),
			server_count,
			team: team && { id: stringToRecordId.encode(team.id), name: team.name },
			role,
			can: BOT_ACTIONS.filter((action) => mayWithBot(role, kind, action)),
			sandbox: bot.production_did ? sandboxOf(bot) : null,
			production: its && { did: production.did, display_name: its.display_name ?? '' },
			sandboxes: sandboxes.map(sandboxOf),
			sandbox_limit: this.sandboxLimit
		};
	}

	private async tokenView(row: BotTokenRow, bot: BotRow): Promise<BotTokenView> {
		return {
			id: stringToRecordId.encode(row.id),
			name: row.name,
			created_at: new Date(row.created_at).toISOString(),
			last_used_at: row.last_used_at ? new Date(row.last_used_at).toISOString() : null,
			...(row.ends_at && { ends_at: new Date(row.ends_at).toISOString() }),
			...(await this.news.madeBy(row.made_by, bot))
		};
	}
}

const kindOf = (bot: BotRow): BotKind => (bot.production_did ? 'sandbox' : 'production');
const sandboxOf = (bot: BotRow): SandboxView => ({
	did: bot.did,
	name: bot.sandbox_name ?? 'Sandbox',
	ends_at: bot.ends_at ? new Date(bot.ends_at).toISOString() : null,
	off: isOff(bot)
});

type PublicProfile = Awaited<ReturnType<IdpPublicService['getPublicProfile']>>;
