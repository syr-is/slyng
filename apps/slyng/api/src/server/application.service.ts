import {
	BadRequestException,
	ConflictException,
	ForbiddenException,
	HttpException,
	Injectable,
	NotFoundException
} from '@nestjs/common';
import {
	APPLY_AGAIN_MS,
	stringToRecordId,
	type ApplicationCreate,
	type ApplicationDecision,
	type ApplicationStatus,
	type ApplicationUpdate,
	type ServerApplication
} from '@slyng/types';
import { AuditLogService } from '../audit-log/audit-log.service';
import type { PaginationOptions } from '../common/pagination';
import { NotificationService } from '../notification/notification.service';
import { ApplicationNewsService } from './application-news.service';
import {
	ServerApplicationRepository,
	ServerBanRepository,
	ServerMemberRepository,
	ServerRepository,
	type ServerApplicationRow,
	type ServerRow
} from './server.repository';
import { ServerService } from './server.service';

/** Asking to join a server, and being let in or not. */
@Injectable()
export class ApplicationService {
	constructor(
		private readonly applications: ServerApplicationRepository,
		private readonly servers: ServerRepository,
		private readonly members: ServerMemberRepository,
		private readonly bans: ServerBanRepository,
		private readonly serverService: ServerService,
		private readonly news: ApplicationNewsService,
		private readonly audit: AuditLogService,
		private readonly notifications: NotificationService
	) {}

	async apply(
		userId: string,
		serverId: string,
		{ answers, invite_code }: ApplicationCreate
	): Promise<ServerApplication> {
		const server = await this.reachable(userId, serverId, invite_code);
		const key = { server_id: server.id, user_id: userId };
		if (await this.bans.findOne({ ...key, active: true })) {
			throw new ForbiddenException('You cannot join this server');
		}
		if (await this.members.findOne(key)) {
			throw new ConflictException('You are already in this server');
		}
		if (!server.applications) {
			throw new ConflictException('You can join this server without applying');
		}
		await this.checked(() => this.serverService.checkSandbox(userId, server));

		const history = await this.applications.historyOf(server.id, userId);
		if (history.some((a) => a.status === 'open')) throw this.alreadyOpen();
		this.checkWait(history);
		const questions = server.questions ?? [];
		if (answers.length !== questions.length) {
			throw new BadRequestException('The questions have changed. Open them again.');
		}
		if (answers.some((answer) => !answer)) {
			throw new BadRequestException('Answer every question');
		}

		const now = new Date();
		const made = await this.applications.add(
			{
				...key,
				answers: questions.map((question, i) => ({ question, answer: answers[i] })),
				invite_code: invite_code ?? null,
				status: 'open',
				created_at: now,
				updated_at: now
			},
			history.length
		);
		if (!made) throw this.alreadyOpen();
		await this.news.changed(made);
		void this.tellReviewers(serverId, server);
		return this.news.view(made, userId);
	}

	async withdraw(userId: string, serverId: string): Promise<void> {
		const open = serverId.startsWith('server:')
			? await this.applications.findOpen(stringToRecordId.decode(serverId), userId)
			: null;
		const now = new Date();
		const closed =
			open &&
			(await this.applications.close(open.id, {
				status: 'withdrawn',
				decided_at: now,
				updated_at: now
			}));
		if (!closed) throw new NotFoundException('There is no application to withdraw');
		await this.news.changed(closed);
	}

	/** The latest one for each server. */
	async mine(userId: string): Promise<ApplicationUpdate[]> {
		const rows = await this.applications.findMany(
			{ user_id: userId },
			{ sort: { field: 'created_at', order: 'desc' } }
		);
		const latest = new Map<string, ServerApplicationRow>();
		for (const row of rows) {
			const id = stringToRecordId.encode(row.server_id);
			if (!latest.has(id)) latest.set(id, row);
		}
		const servers = await this.servers.findByIds([...latest.values()].map((a) => a.server_id));
		const names = new Map(servers.map((s) => [stringToRecordId.encode(s.id), s.name]));
		return Promise.all(
			[...latest]
				.filter(([id]) => names.has(id))
				.map(async ([id, row]) => ({
					application: await this.news.view(row, userId),
					server_name: names.get(id) as string
				}))
		);
	}

	async list(
		viewer: string,
		serverId: string,
		options: PaginationOptions & { status?: ApplicationStatus }
	): Promise<{ items: ServerApplication[]; total: number }> {
		const { items, total } = await this.applications.findPage(
			{
				server_id: stringToRecordId.decode(serverId),
				...(options.status ? { status: options.status } : {})
			},
			{
				limit: Math.min(Math.max(1, options.limit ?? 25), 100),
				offset: Math.max(0, options.offset ?? 0),
				sort: { field: 'created_at', order: options.order ?? 'desc' },
				search: options.q ? { fields: ['user_id', 'reason'], query: options.q } : undefined
			}
		);
		return { items: await Promise.all(items.map((row) => this.news.view(row, viewer))), total };
	}

	/** The route has checked that `actor` may review. Of two answers at once, the first counts. */
	async answer(
		actor: string,
		serverId: string,
		applicationId: string,
		{ action, reason }: ApplicationDecision
	): Promise<ServerApplication> {
		const row = applicationId.startsWith('server_application:')
			? await this.applications.findById(applicationId)
			: null;
		if (!row || stringToRecordId.encode(row.server_id) !== serverId) {
			throw new NotFoundException('Application not found');
		}
		if (row.status !== 'open') throw this.answered();
		const now = new Date();
		const decision = {
			status: action === 'accept' ? ('accepted' as const) : ('declined' as const),
			decided_by: actor,
			decided_at: now,
			reason: reason || null,
			updated_at: now
		};
		if (action === 'accept') {
			const ban = { server_id: row.server_id, user_id: row.user_id, active: true };
			if (await this.bans.findOne(ban)) {
				throw new ConflictException('This person is banned. End the ban to let them in.');
			}
			await this.serverService.letIn(row.server_id, row.user_id, {
				application: row.id,
				decision,
				invite: row.invite_code
			});
		} else if (!(await this.applications.close(row.id, decision))) {
			throw this.answered();
		}

		const after = { ...row, ...decision };
		await this.audit.record({
			serverId,
			actorId: actor,
			action: action === 'accept' ? 'application_accept' : 'application_decline',
			targetKind: 'member',
			targetId: row.user_id,
			targetUserId: row.user_id,
			reason: reason || undefined
		});
		await this.news.changed(after);
		void this.tellResult(after);
		return this.news.view(after, actor);
	}

	/** On the list, or with an invite that lets this person in. Otherwise it isn't there. */
	private async reachable(userId: string, serverId: string, code?: string): Promise<ServerRow> {
		const server = serverId.startsWith('server:') ? await this.servers.findById(serverId) : null;
		if (code) {
			const invite = await this.checked(() => this.serverService.checkInvite(userId, code));
			if (server && stringToRecordId.encode(invite.server_id) === serverId) return server;
		} else if (server?.listed) return server;
		throw new NotFoundException('Server not found');
	}

	private async checked<T>(run: () => Promise<T>): Promise<T> {
		try {
			return await run();
		} catch (err) {
			if (err instanceof HttpException) throw err;
			throw new BadRequestException(err instanceof Error ? err.message : 'That did not work');
		}
	}

	private checkWait(history: ServerApplicationRow[]): void {
		const last = history.find((a) => a.status === 'declined');
		if (!last?.decided_at) return;
		const again = new Date(new Date(last.decided_at).getTime() + APPLY_AGAIN_MS);
		if (again <= new Date()) return;
		throw new ForbiddenException({
			statusCode: 403,
			error: 'Forbidden',
			message: `This server declined your last application. You can apply again on ${again.toISOString().slice(0, 10)}.`,
			apply_again_at: again.toISOString()
		});
	}

	private alreadyOpen = () => new ConflictException('You have already applied to this server');
	private answered = () => new ConflictException('This application was already answered');

	private async tellReviewers(serverId: string, server: ServerRow): Promise<void> {
		const url = `/channels/${encodeURIComponent(serverId)}/settings?tab=applications`;
		for (const did of await this.news.reviewers(serverId)) {
			await this.notifications.tell(did, {
				title: server.name,
				body: 'Someone applied to join',
				tag: `applications:${serverId}`,
				url
			});
		}
	}

	private async tellResult(row: ServerApplicationRow): Promise<void> {
		const server = await this.servers.findById(row.server_id);
		if (!server) return;
		const serverId = stringToRecordId.encode(row.server_id);
		const accepted = row.status === 'accepted';
		await this.notifications.tell(row.user_id, {
			title: server.name,
			body: accepted ? 'You were accepted. Come in!' : 'Your application was declined',
			tag: `application:${serverId}`,
			url: accepted ? `/channels/${encodeURIComponent(serverId)}` : '/channels/@me'
		});
	}
}
