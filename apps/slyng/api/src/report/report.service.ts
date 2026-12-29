import {
	BadRequestException,
	ConflictException,
	Injectable,
	NotFoundException,
	Optional
} from '@nestjs/common';
import {
	WsOp,
	stringToRecordId,
	type ReportClose,
	type ReportCreate,
	type ReportStatus
} from '@slyng/types';
import { AuditLogService } from '../audit-log/audit-log.service';
import { ChannelRepository } from '../channel/channel.repository';
import type { PaginationOptions } from '../common/pagination';
import { ChatGateway } from '../gateway/chat.gateway';
import { MessageRepository } from '../message/message.repository';
import { ServerMemberRepository } from '../server/server.repository';
import { ReportRepository, type ReportRow } from './report.repository';

@Injectable()
export class ReportService {
	constructor(
		private readonly reports: ReportRepository,
		private readonly messages: MessageRepository,
		private readonly channels: ChannelRepository,
		private readonly members: ServerMemberRepository,
		private readonly audit: AuditLogService,
		@Optional() private readonly gateway?: ChatGateway
	) {}

	async reportMessage(
		channelId: string,
		messageId: string,
		reporterId: string,
		input: ReportCreate
	): Promise<void> {
		const [channel, message] = await Promise.all([
			this.channels.findById(channelId),
			this.messages.findById(messageId)
		]);
		if (!message || message.deleted) throw new NotFoundException('Message not found');
		if (!channel?.server_id) {
			throw new BadRequestException(
				'Direct messages have no moderators. You can block this person instead.'
			);
		}
		await this.create(stringToRecordId.encode(channel.server_id), reporterId, input, {
			target_user_id: message.sender_id,
			message_id: message.id,
			channel_id: channel.id,
			content: message.content ?? null
		});
	}

	async reportMember(
		serverId: string,
		targetUserId: string,
		reporterId: string,
		input: ReportCreate
	): Promise<void> {
		const member = await this.members.findOne({
			server_id: stringToRecordId.decode(serverId),
			user_id: targetUserId
		});
		if (!member) throw new NotFoundException('Member not found');
		await this.create(serverId, reporterId, input, {
			target_user_id: targetUserId,
			message_id: null,
			channel_id: null,
			content: null
		});
	}

	/**
	 * Not written to the audit log. Its live event reaches every member, and
	 * nobody should learn that a report was made, least of all its subject.
	 * What moderators do about a report is logged, in `close`.
	 */
	private async create(
		serverId: string,
		reporterId: string,
		input: ReportCreate,
		target: Pick<ReportRow, 'target_user_id' | 'message_id' | 'channel_id' | 'content'>
	): Promise<void> {
		if (target.target_user_id === reporterId) {
			throw new BadRequestException('You cannot report yourself');
		}
		const server_id = stringToRecordId.decode(serverId);
		const already = await this.reports.findOne({
			server_id,
			reporter_id: reporterId,
			target_user_id: target.target_user_id,
			message_id: target.message_id,
			status: 'open'
		});
		if (already) throw new ConflictException('You have already reported this');

		const now = new Date();
		await this.reports.create({
			server_id,
			reporter_id: reporterId,
			...target,
			reason: input.reason,
			details: input.details || null,
			status: 'open',
			created_at: now,
			updated_at: now
		});
		this.changed(serverId);
	}

	list(serverId: string, options: PaginationOptions & { status?: ReportStatus }) {
		return this.reports.findPage(
			{
				server_id: stringToRecordId.decode(serverId),
				...(options.status ? { status: options.status } : {})
			},
			{
				limit: Math.min(options.limit ?? 25, 100),
				offset: options.offset,
				sort: { field: 'created_at', order: options.order ?? 'desc' },
				search: options.q
					? { fields: ['content', 'details', 'target_user_id'], query: options.q }
					: undefined
			}
		);
	}

	async close(serverId: string, reportId: string, actorId: string, { status }: ReportClose) {
		const report = await this.reports.findById(reportId);
		if (!report || stringToRecordId.encode(report.server_id) !== serverId) {
			throw new NotFoundException('Report not found');
		}
		if (report.status !== 'open') throw new ConflictException('This report is already closed');
		const now = new Date();
		const updated = await this.reports.merge(report.id, {
			status,
			closed_by: actorId,
			closed_at: now,
			updated_at: now
		});
		this.changed(serverId);
		const messageId = report.message_id ? stringToRecordId.encode(report.message_id) : null;
		await this.audit.record({
			serverId,
			actorId,
			action: 'report_close',
			targetKind: messageId ? 'message' : 'member',
			targetId: messageId ?? report.target_user_id,
			targetUserId: report.target_user_id,
			channelId: report.channel_id ? stringToRecordId.encode(report.channel_id) : undefined,
			metadata: { status, reason: report.reason }
		});
		return updated;
	}

	private changed(serverId: string) {
		this.gateway?.emitToServer(serverId, {
			op: WsOp.REPORT_UPDATE,
			d: { server_id: serverId }
		});
	}
}
