import {
	BadRequestException,
	ConflictException,
	ForbiddenException,
	Injectable,
	NotFoundException
} from '@nestjs/common';
import {
	stringToRecordId,
	WsOp,
	type ReportClose,
	type ReportStatus,
	type SiteReport,
	type SiteReportCreate
} from '@slyng/types';
import type { PaginationOptions } from '../common/pagination';
import { ChatGateway } from '../gateway/chat.gateway';
import { IdpAuditService } from '../idp/idp-audit.service';
import { isVisible, PostRepository } from '../idp/idp-post.repository';
import { InstanceAdminService } from '../idp/instance-admin.service';
import { ServerRepository } from '../server/server.repository';
import { SiteReportRepository, type SiteReportRow } from './site-report.repository';

const MAX_CONTENT = 2000;
const text = (...parts: (string | null | undefined)[]) =>
	parts.filter(Boolean).join('\n\n').slice(0, MAX_CONTENT) || null;

/** Reports to the admins of the site, about what is public on it. */
@Injectable()
export class SiteReportService {
	constructor(
		private readonly reports: SiteReportRepository,
		private readonly posts: PostRepository,
		private readonly servers: ServerRepository,
		private readonly admins: InstanceAdminService,
		private readonly audit: IdpAuditService,
		private readonly gateway: ChatGateway
	) {}

	async create(reporter_id: string, input: SiteReportCreate): Promise<void> {
		const target = await this.target(input);
		if (!target) throw new NotFoundException('This is no longer here');
		if (target.target_did === reporter_id) {
			throw new BadRequestException('You cannot report yourself');
		}
		const thing = { kind: input.kind, target_did: target.target_did, target_id: input.id };
		if (await this.reports.findOne({ ...thing, reporter_id, status: 'open' })) {
			throw new ConflictException('You have already reported this');
		}
		await this.reports.create({
			...thing,
			reporter_id,
			content: target.content,
			reason: input.reason,
			details: input.details || null,
			status: 'open',
			closed_by: null,
			closed_at: null,
			created_at: new Date()
		});
		await this.changed();
	}

	async list(
		admin: string,
		options: PaginationOptions & { status?: ReportStatus }
	): Promise<{ items: SiteReport[]; total: number }> {
		await this.assertAdmin(admin);
		const { items, total } = await this.reports.findPage(
			options.status ? { status: options.status } : {},
			{
				limit: Math.min(Math.max(1, options.limit ?? 25), 100),
				offset: Math.max(0, options.offset ?? 0),
				sort: { field: 'created_at', order: options.order ?? 'desc' },
				search: options.q
					? { fields: ['content', 'details', 'target_did'], query: options.q }
					: undefined
			}
		);
		return { total, items: await Promise.all(items.map((row) => this.view(row))) };
	}

	async close(admin: string, reportId: string, status: ReportClose['status']): Promise<void> {
		await this.assertAdmin(admin);
		const id = stringToRecordId.decode(reportId);
		const report = id.tb === 'site_report' ? await this.reports.findById(id) : null;
		if (!report) throw new NotFoundException('Report not found');
		if (report.status !== 'open') throw new ConflictException('This report is already closed');
		await this.reports.merge(report.id, { status, closed_by: admin, closed_at: new Date() });
		void this.audit.record({
			actorDid: admin,
			action: 'site_report_close',
			targetKind: report.kind === 'post' ? 'post' : 'server',
			targetId: report.target_id,
			metadata: { status, reason: report.reason }
		});
		await this.changed();
	}

	/** Only what is public can be reported here, and nobody learns of anything else. */
	private async target(
		input: SiteReportCreate
	): Promise<Pick<SiteReportRow, 'target_did' | 'content'> | null> {
		if (input.kind === 'post') {
			const post = input.did ? await this.posts.findByComposite(input.did, input.id) : null;
			if (!input.did || !post || !isVisible(post)) return null;
			const files = post.media_urls?.join('\n');
			return {
				target_did: input.did,
				content: text(post.title, post.description, post.content, files)
			};
		}
		const id = stringToRecordId.decode(input.id);
		const server = id.tb === 'server' ? await this.servers.findById(id) : null;
		if (!server || server.listed !== true) return null;
		return { target_did: server.owner_id, content: text(server.name, server.description) };
	}

	private async view(row: SiteReportRow): Promise<SiteReport> {
		const post =
			row.kind === 'post' ? await this.posts.findByComposite(row.target_did, row.target_id) : null;
		const there = !!post && isVisible({ ...post, hidden: false });
		return {
			...row,
			id: stringToRecordId.encode(row.id),
			closed_at: row.closed_at ? new Date(row.closed_at).toISOString() : null,
			created_at: new Date(row.created_at).toISOString(),
			...(row.kind === 'post' && {
				post_state: !there ? 'gone' : post.hidden ? 'hidden' : 'shown'
			})
		};
	}

	private async assertAdmin(did: string): Promise<void> {
		if (!(await this.admins.isAdmin(did))) throw new ForbiddenException('Instance admin only');
	}

	private async changed(): Promise<void> {
		for (const did of await this.admins.adminDids()) {
			this.gateway.emitToUser(did, { op: WsOp.SITE_REPORT_UPDATE, d: {} });
		}
	}
}
