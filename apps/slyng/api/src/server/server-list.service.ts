import {
	BadRequestException,
	ForbiddenException,
	Injectable,
	NotFoundException
} from '@nestjs/common';
import {
	WsOp,
	normalizeTag,
	stringToRecordId,
	type JoinAnswer,
	type ListedServer,
	type ServerListing,
	type ServerListingView
} from '@slyng/types';
import { AuditLogService } from '../audit-log/audit-log.service';
import type { PaginationOptions } from '../common/pagination';
import { ChatGateway } from '../gateway/chat.gateway';
import { IdpAuditService } from '../idp/idp-audit.service';
import { InstanceAdminService } from '../idp/instance-admin.service';
import {
	ServerApplicationRepository,
	ServerBanRepository,
	ServerMemberRepository,
	ServerRepository,
	memberView,
	type ServerRow
} from './server.repository';
import { ServerService } from './server.service';

/** The site's public list of servers, and joining from it. */
@Injectable()
export class ServerListService {
	constructor(
		private readonly servers: ServerRepository,
		private readonly members: ServerMemberRepository,
		private readonly bans: ServerBanRepository,
		private readonly applications: ServerApplicationRepository,
		private readonly serverService: ServerService,
		private readonly admins: InstanceAdminService,
		private readonly audit: AuditLogService,
		private readonly accountAudit: IdpAuditService,
		private readonly gateway: ChatGateway
	) {}

	/** What admins took off it is only for them to see. */
	async listed(
		viewer: string,
		blocked: boolean,
		{ tag, ...page }: PaginationOptions & { tag?: string }
	): Promise<{ items: ListedServer[]; total: number }> {
		if (blocked) await this.assertAdmin(viewer);
		const wanted = tag ? normalizeTag(tag) : undefined;
		if (tag && !wanted) return { items: [], total: 0 };
		const [{ items, total }, memberships, open] = await Promise.all([
			this.servers.findListed(blocked, { ...page, tag: wanted ?? undefined }),
			this.members.findMany({ user_id: viewer }),
			this.applications.findMany({ user_id: viewer, status: 'open' })
		]);
		const joined = new Set(memberships.map((m) => stringToRecordId.encode(m.server_id)));
		const applied = new Set(open.map((a) => stringToRecordId.encode(a.server_id)));
		return {
			total,
			items: items.map((server) => {
				const id = stringToRecordId.encode(server.id);
				return {
					id,
					name: server.name,
					description: server.description ?? '',
					icon_url: server.icon_url ?? null,
					banner_url: server.banner_url ?? null,
					tags: server.tags ?? [],
					member_count: server.member_count ?? 0,
					applications: !!server.applications,
					standing: joined.has(id) ? 'member' : applied.has(id) ? 'applied' : 'none'
				};
			})
		};
	}

	async listing(serverId: string): Promise<ServerListingView> {
		return this.view(await this.server(serverId));
	}

	async setListing(
		actor: string,
		serverId: string,
		input: ServerListing
	): Promise<ServerListingView> {
		const before = await this.server(serverId);
		if (input.listed) {
			if (before.list_blocked) {
				throw new ForbiddenException('An admin of this site took this server off the list');
			}
			if (before.sandbox_did) {
				throw new BadRequestException('Test servers of bots cannot be on the public list');
			}
			if (!before.description?.trim()) {
				throw new BadRequestException('Write a description of your server first');
			}
		}
		const was = this.view(before);
		const changes = Object.fromEntries(
			(['listed', 'tags', 'applications', 'questions'] as const).flatMap((key) =>
				input[key] === undefined || JSON.stringify(input[key]) === JSON.stringify(was[key])
					? []
					: [[key, input[key]]]
			)
		);
		if (!Object.keys(changes).length) return was;
		const after = await this.servers.merge(before.id, { ...changes, updated_at: new Date() });
		await this.audit.record({
			serverId,
			actorId: actor,
			action: 'server_update',
			targetKind: 'server',
			targetId: serverId,
			metadata: { changes }
		});
		this.changed(after, was.listed);
		return this.view(after);
	}

	/** An admin takes a server off the list, or lets it back on. */
	async setBlocked(admin: string, serverId: string, blocked: boolean): Promise<void> {
		await this.assertAdmin(admin);
		const server = await this.server(serverId);
		if (blocked ? !server.listed : !server.list_blocked) {
			throw new NotFoundException('Server not found');
		}
		const after = await this.servers.merge(server.id, { listed: false, list_blocked: blocked });
		void this.accountAudit.record({
			actorDid: admin,
			action: blocked ? 'server_unlist' : 'server_list_allow',
			targetKind: 'server',
			targetId: serverId
		});
		this.changed(after, true);
	}

	/** One press and in. A server that isn't listed looks as if it didn't exist. */
	async join(userId: string, serverId: string): Promise<JoinAnswer> {
		const server = await this.server(serverId);
		if (!server.listed) throw new NotFoundException('Server not found');
		const key = { server_id: server.id, user_id: userId };
		if (await this.bans.findOne({ ...key, active: true })) {
			throw new ForbiddenException('You cannot join this server');
		}
		if (await this.members.findOne(key)) return { server_id: serverId, already_member: true };
		await this.serverService.checkSandbox(userId, server);
		if (server.applications) {
			return {
				server_id: serverId,
				application_required: true,
				questions: server.questions ?? [],
				applied: !!(await this.applications.findOpen(server.id, userId))
			};
		}
		const result = await this.serverService.letIn(server.id, userId, {});
		return { server_id: serverId, already_member: result === 'already' };
	}

	private view(server: ServerRow): ServerListingView {
		return {
			listed: !!server.listed,
			tags: server.tags ?? [],
			applications: !!server.applications,
			questions: server.questions ?? [],
			list_blocked: !!server.list_blocked
		};
	}

	/** Members only hear that something changed. The settings fetch what. */
	private changed(server: ServerRow, wasListed: boolean): void {
		this.gateway.emitToServer(stringToRecordId.encode(server.id), {
			op: WsOp.SERVER_UPDATE,
			d: memberView(server)
		});
		if (wasListed || server.listed) this.serverService.listChanged();
	}

	private async server(serverId: string): Promise<ServerRow> {
		const server = serverId.startsWith('server:') ? await this.servers.findById(serverId) : null;
		if (!server) throw new NotFoundException('Server not found');
		return server;
	}

	private async assertAdmin(did: string): Promise<void> {
		if (!(await this.admins.isAdmin(did))) throw new ForbiddenException('Instance admin only');
	}
}
