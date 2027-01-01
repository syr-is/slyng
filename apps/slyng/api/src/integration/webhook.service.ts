import {
	BadRequestException,
	ConflictException,
	ForbiddenException,
	Injectable,
	NotFoundException
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { RecordId } from 'surrealdb';
import {
	stringToRecordId,
	WEBHOOKS_PER_CHANNEL,
	WsOp,
	type CreateWebhook,
	type UpdateWebhook,
	type WebhookView
} from '@slyng/types';
import { AuditLogService } from '../audit-log/audit-log.service';
import { MemberAccessService } from '../auth/member-access.service';
import { ChannelRepository } from '../channel/channel.repository';
import { hashToken, newToken } from '../common/access-token';
import { ChatGateway } from '../gateway/chat.gateway';
import { MessageService } from '../message/message.service';
import { RoleService } from '../role/role.service';
import { WebhookRepository, type WebhookRow } from './integration.repository';

@Injectable()
export class WebhookService {
	constructor(
		private readonly config: ConfigService,
		private readonly webhooks: WebhookRepository,
		private readonly channels: ChannelRepository,
		private readonly roles: RoleService,
		private readonly access: MemberAccessService,
		private readonly messages: MessageService,
		private readonly audit: AuditLogService,
		private readonly gateway: ChatGateway
	) {}

	/** Those in channels the caller can see. */
	async list(serverId: string, actor: string): Promise<WebhookView[]> {
		const rows = await this.webhooks.findMany(
			{ server_id: stringToRecordId.decode(serverId), deleted: false },
			{ sort: { field: 'created_at', order: 'asc' } }
		);
		const views = rows.map((row) => this.view(row));
		const readable = await this.access.canReadChannels(
			actor,
			views.map((w) => w.channel_id)
		);
		return views.filter((w) => readable.has(w.channel_id));
	}

	async create(
		serverId: string,
		actor: string,
		input: CreateWebhook
	): Promise<{ webhook: WebhookView; url: string }> {
		const channel_id = await this.channelFor(serverId, actor, input.channel_id);
		if ((await this.webhooks.count({ channel_id, deleted: false })) >= WEBHOOKS_PER_CHANNEL) {
			throw new ConflictException(`A channel can have up to ${WEBHOOKS_PER_CHANNEL} webhooks`);
		}
		const { token, token_hash } = newToken();
		const row = await this.webhooks.create({
			server_id: stringToRecordId.decode(serverId),
			channel_id,
			name: input.name,
			avatar_url: input.avatar_url ?? null,
			token_hash,
			deleted: false,
			created_at: new Date()
		});
		this.changed(row, actor, 'webhook_create');
		return { webhook: this.view(row), url: this.url(row, token) };
	}

	async update(
		serverId: string,
		id: string,
		actor: string,
		input: UpdateWebhook
	): Promise<WebhookView> {
		const webhook = await this.managed(serverId, id, actor);
		const row = await this.webhooks.merge(webhook.id, {
			...(input.name === undefined ? {} : { name: input.name }),
			...(input.avatar_url === undefined ? {} : { avatar_url: input.avatar_url }),
			...(input.channel_id === undefined
				? {}
				: { channel_id: await this.channelFor(serverId, actor, input.channel_id) })
		});
		this.changed(row, actor, 'webhook_update');
		this.gateway.broadcastProfileUpdate(stringToRecordId.encode(row.id));
		return this.view(row);
	}

	/** A new address. The old one stops working. */
	async renewUrl(serverId: string, id: string, actor: string): Promise<{ url: string }> {
		const webhook = await this.managed(serverId, id, actor);
		const { token, token_hash } = newToken();
		await this.webhooks.merge(webhook.id, { token_hash });
		this.changed(webhook, actor, 'webhook_update');
		return { url: this.url(webhook, token) };
	}

	async delete(serverId: string, id: string, actor: string): Promise<void> {
		const webhook = await this.managed(serverId, id, actor);
		await this.webhooks.merge(webhook.id, { deleted: true, token_hash: '' });
		this.changed(webhook, actor, 'webhook_delete');
	}

	/** Name and picture, for whoever is reading its messages. */
	async profile(id: string, actor: string): Promise<Pick<WebhookView, 'name' | 'avatar_url'>> {
		const webhook = await this.webhooks.findById(id);
		if (
			!webhook ||
			!(await this.access.isAllowed(actor, stringToRecordId.encode(webhook.server_id)))
		) {
			throw new NotFoundException('Webhook not found');
		}
		return { name: webhook.name, avatar_url: webhook.avatar_url };
	}

	/** Called by whoever holds the address, with no account. */
	async post(id: string, token: string, content: string): Promise<{ id: string }> {
		const webhook = await this.webhooks.findById(`webhook:${id}`);
		if (!webhook || webhook.deleted || webhook.token_hash !== hashToken(token)) {
			throw new NotFoundException('Webhook not found');
		}
		const channel = await this.channels.findById(webhook.channel_id);
		if (!channel || channel.deleted) throw new NotFoundException('Its channel is gone');
		const message = await this.messages.create(
			stringToRecordId.encode(webhook.channel_id),
			stringToRecordId.encode(webhook.id),
			content,
			[],
			[],
			{ fromWebhook: true }
		);
		return { id: stringToRecordId.encode(message.id as RecordId) };
	}

	private async managed(serverId: string, id: string, actor: string): Promise<WebhookRow> {
		const webhook = await this.webhooks.findById(id);
		if (!webhook || webhook.deleted || stringToRecordId.encode(webhook.server_id) !== serverId) {
			throw new NotFoundException('Webhook not found');
		}
		await this.channelFor(serverId, actor, stringToRecordId.encode(webhook.channel_id));
		return webhook;
	}

	/** The route checks the server. A channel can say otherwise about itself. */
	private async channelFor(serverId: string, actor: string, id: string): Promise<RecordId> {
		const channel = await this.channels.findById(id);
		if (
			!channel?.server_id ||
			channel.type !== 'text' ||
			stringToRecordId.encode(channel.server_id) !== serverId
		) {
			throw new BadRequestException('Pick a text channel on this server');
		}
		const refusal = 'You cannot manage this channel';
		// Someone who can't see it isn't told more than that.
		if (!(await this.access.canReadChannels(actor, [id])).has(id)) {
			throw new ForbiddenException(refusal);
		}
		await this.roles.requirePermission(actor, serverId, 'MANAGE_CHANNELS', id, refusal);
		return channel.id;
	}

	private view(row: WebhookRow): WebhookView {
		return {
			id: stringToRecordId.encode(row.id),
			channel_id: stringToRecordId.encode(row.channel_id),
			name: row.name,
			avatar_url: row.avatar_url
		};
	}

	private url(row: WebhookRow, token: string): string {
		const origin = this.config.get('PUBLIC_URL', 'http://localhost:5174').replace(/\/+$/, '');
		return `${origin}/api/webhooks/${String(row.id.id)}/${token}`;
	}

	private changed(
		row: WebhookRow,
		actorId: string,
		action: 'webhook_create' | 'webhook_update' | 'webhook_delete'
	): void {
		const serverId = stringToRecordId.encode(row.server_id);
		this.gateway.emitToServer(serverId, {
			op: WsOp.INTEGRATIONS_UPDATE,
			d: { server_id: serverId }
		});
		void this.audit.record({
			serverId,
			actorId,
			action,
			targetKind: 'webhook',
			targetId: stringToRecordId.encode(row.id),
			channelId: stringToRecordId.encode(row.channel_id)
		});
	}
}
