import { WebhookRepository } from '../integration/integration.repository';
import { BadRequestException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { RecordId } from 'surrealdb';
import {
	DEFAULT_DM_LEVEL,
	DEFAULT_SERVER_LEVEL,
	Permissions,
	stringToRecordId,
	WEBHOOK_SENDER,
	WsOp,
	type NotificationLevel,
	type NotificationLevelSet,
	type NotificationSettings,
	type PushMessage,
	type PushSubscribe
} from '@slyng/types';
import { UserRepository } from '../auth/user.repository';
import {
	ChannelParticipantRepository,
	ThreadFollowRepository,
	isAccepted,
	type ChannelRow
} from '../channel/channel.repository';
import { ChatGateway } from '../gateway/chat.gateway';
import { FeedService, type NewMention } from '../idp/feed.service';
import { IdpProfileRepository, LocalAccountRepository } from '../idp/idp.repository';
import type { MessageRow } from '../message/message.repository';
import { RelationService } from '../relation/relation.service';
import { RoleService } from '../role/role.service';
import { ServerMemberRepository, ServerRepository } from '../server/server.repository';
import { describe, describePost, effectiveLevel, type Reason } from './notification-text';
import {
	NotificationLevelRepository,
	PushSubscriptionRepository,
	type PushSubscriptionRow
} from './notification.repository';
import { PushSenderService } from './push-sender.service';

/** Decides who hears about a message while the app is closed. */
@Injectable()
export class NotificationService implements OnModuleInit {
	private readonly logger = new Logger(NotificationService.name);

	constructor(
		private readonly levels: NotificationLevelRepository,
		private readonly subscriptions: PushSubscriptionRepository,
		private readonly sender: PushSenderService,
		private readonly users: UserRepository,
		private readonly servers: ServerRepository,
		private readonly members: ServerMemberRepository,
		private readonly participants: ChannelParticipantRepository,
		private readonly follows: ThreadFollowRepository,
		private readonly webhooks: WebhookRepository,
		private readonly accounts: LocalAccountRepository,
		private readonly profiles: IdpProfileRepository,
		private readonly roles: RoleService,
		private readonly relations: RelationService,
		private readonly gateway: ChatGateway,
		private readonly feed: FeedService
	) {}

	onModuleInit(): void {
		this.feed.mentioned.subscribe((news) => void this.mentionedInPost(news));
	}

	// ── Settings ──

	async settings(did: string): Promise<NotificationSettings> {
		const [user, rows, push_key] = await Promise.all([
			this.users.findOne({ did }),
			this.levels.findMany({ did }),
			this.sender.publicKey()
		]);
		return {
			previews: user?.notification_previews === true,
			levels: Object.fromEntries(rows.map((r) => [r.target, r.level])),
			push_key
		};
	}

	async setPreviews(did: string, previews: boolean): Promise<NotificationSettings> {
		await this.users.mergeWhere({ did }, { notification_previews: previews });
		return this.changed(did);
	}

	async setLevel(did: string, input: NotificationLevelSet): Promise<NotificationSettings> {
		if (input.level) await this.levels.set(did, input.target, input.level);
		else await this.levels.deleteWhere({ did, target: input.target });
		return this.changed(did);
	}

	async subscribe(did: string, sessionId: string, input: PushSubscribe): Promise<void> {
		if (!this.sender.allowed(input.endpoint)) {
			throw new BadRequestException('This push address is not allowed');
		}
		await this.subscriptions.save({
			did,
			session: new RecordId('platform_session', sessionId),
			endpoint: input.endpoint,
			...input.keys
		});
	}

	async unsubscribe(did: string, endpoint: string): Promise<void> {
		await this.subscriptions.deleteWhere({ did, endpoint });
	}

	private async changed(did: string): Promise<NotificationSettings> {
		const settings = await this.settings(did);
		this.gateway.emitToUser(did, { op: WsOp.NOTIFICATION_SETTINGS, d: settings });
		return settings;
	}

	// ── Sending ──

	/** Never holds up or fails the message it is about. */
	messageSent(message: MessageRow, channel: ChannelRow, mentioned: string[]): void {
		void this.notify(message, channel, mentioned).catch((err: Error) =>
			this.logger.error(`Notifications failed: ${err.message}`)
		);
	}

	private async notify(message: MessageRow, channel: ChannelRow, mentioned: string[]) {
		const channelId = stringToRecordId.encode(channel.id);
		const serverId = channel.server_id ? stringToRecordId.encode(channel.server_id) : null;
		const reasons = serverId
			? await this.serverRecipients(channel, channelId, serverId, mentioned)
			: await this.directRecipients(channel, channelId);
		reasons.delete(message.sender_id);
		if (!reasons.size) return;

		const byPerson = new Map<string, PushSubscriptionRow[]>();
		for (const row of await this.subscriptions.findLive([...reasons.keys()])) {
			byPerson.set(row.did, [...(byPerson.get(row.did) ?? []), row]);
		}
		if (!byPerson.size) return;

		const [senderName, server] = await Promise.all([
			this.authorOf(message),
			serverId ? this.servers.findById(serverId) : null
		]);
		await Promise.all(
			[...byPerson].map(async ([did, devices]) => {
				const reason = reasons.get(did) as Reason;
				if (!(await this.wants(did, message.sender_id, reason, serverId, channelId))) return;
				const user = await this.users.findOne({ did });
				if (user?.preferred_status === 'dnd') return;
				const push = describe(
					{
						reason,
						sender: senderName,
						channelId,
						channelName: channel.name ?? null,
						serverId,
						serverName: server?.name ?? null,
						content: message.content,
						hasFile: !!message.attachments?.length,
						hasPoll: !!message.poll
					},
					user?.notification_previews === true
				);
				await Promise.all(devices.map((device) => this.sender.send(device, push)));
			})
		);
	}

	/** Something about the account itself, on every device of that person. Never fails. */
	async tell(did: string, push: PushMessage): Promise<void> {
		try {
			const devices = await this.subscriptions.findLive([did]);
			await Promise.all(devices.map((device) => this.sender.send(device, push)));
		} catch (err) {
			this.logger.error(`Notifications failed: ${(err as Error).message}`);
		}
	}

	/** Whether they want to hear of this person was checked already. */
	private async mentionedInPost({ did, post }: NewMention): Promise<void> {
		const user = await this.users.findOne({ did }).catch(() => null);
		if (!user || user.preferred_status === 'dnd') return;
		const push = describePost(
			await this.nameOf(post.did).catch(() => 'Someone'),
			post,
			user.notification_previews === true
		);
		await this.tell(did, push);
	}

	private async authorOf({ sender_id, via_bot }: MessageRow): Promise<string> {
		const [person, bot] = await Promise.all([sender_id, via_bot].map((d) => d && this.nameOf(d)));
		return bot ? `${person}, through ${bot}` : (person ?? '');
	}

	/** Those mentioned, plus those who asked to hear about everything. */
	private async serverRecipients(
		channel: ChannelRow,
		channelId: string,
		serverId: string,
		mentioned: string[]
	) {
		if (channel.parent_id) {
			return this.threadRecipients(channel, channelId, serverId, mentioned);
		}
		const chosen = new Map<string, Map<string, NotificationLevel>>();
		for (const { did, target, level } of await this.levels.findForTargets([channelId, serverId])) {
			chosen.set(did, (chosen.get(did) ?? new Map()).set(target, level));
		}
		const levelOf = (did: string) =>
			effectiveLevel(chosen.get(did) ?? new Map(), channelId, serverId, DEFAULT_SERVER_LEVEL);
		const reasons = new Map<string, Reason>();
		for (const did of chosen.keys()) if (levelOf(did) === 'all') reasons.set(did, 'message');
		for (const did of mentioned) if (levelOf(did) !== 'none') reasons.set(did, 'mention');
		return reasons;
	}

	/** In a thread, following it means wanting to hear about it. */
	private async threadRecipients(
		thread: ChannelRow,
		threadId: string,
		serverId: string,
		mentioned: string[]
	) {
		const parentId = stringToRecordId.encode(thread.parent_id as RecordId);
		const followers = (await this.follows.findMany({ thread_id: thread.id })).map((f) => f.user_id);
		const people = [...new Set([...followers, ...mentioned])];
		const chosen = new Map<string, Map<string, NotificationLevel>>();
		for (const row of await this.levels.findForTargets([threadId, parentId, serverId], people)) {
			chosen.set(row.did, (chosen.get(row.did) ?? new Map()).set(row.target, row.level));
		}
		const reasons = new Map<string, Reason>();
		for (const did of people) {
			const levels = chosen.get(did) ?? new Map();
			const around = effectiveLevel(levels, parentId, serverId, DEFAULT_SERVER_LEVEL);
			const level = levels.get(threadId) ?? (around === 'none' ? 'none' : 'all');
			if (level === 'none') continue;
			if (mentioned.includes(did)) reasons.set(did, 'mention');
			else if (level === 'all') reasons.set(did, 'message');
		}
		return reasons;
	}

	private async directRecipients(channel: ChannelRow, channelId: string) {
		const people = (await this.participants.findMany({ channel_id: channel.id }))
			.filter(isAccepted)
			.map((p) => p.user_id);
		const chosen = new Map(
			(await this.levels.findForTargets([channelId], people)).map((r) => [r.did, r.level])
		);
		return new Map<string, Reason>(
			people
				.filter((did) => (chosen.get(did) ?? DEFAULT_DM_LEVEL) === 'all')
				.map((did) => [did, channel.type === 'group' ? 'group' : 'direct'])
		);
	}

	/** Mentions were already checked for access; "all messages" was not. */
	private async wants(
		did: string,
		sender: string,
		reason: Reason,
		serverId: string | null,
		channelId: string
	): Promise<boolean> {
		if (await this.relations.isBlockedByEither(did, sender)) return false;
		if (await this.relations.isIgnored(did, sender)) return false;
		if (reason !== 'message' || !serverId) return true;
		const server_id = stringToRecordId.decode(serverId);
		return (
			!!(await this.members.findOne({ server_id, user_id: did })) &&
			this.roles.hasPermission(did, serverId, Permissions.READ_MESSAGES, channelId)
		);
	}

	/** Only people hosted here: asking another server would delay everyone. */
	private async nameOf(did: string): Promise<string> {
		if (did.startsWith(WEBHOOK_SENDER)) {
			return (await this.webhooks.findById(did))?.name ?? 'Someone';
		}
		const account = await this.accounts.findByDid(did);
		if (!account) return 'Someone';
		const profile = await this.profiles.findByAccountId(account.id);
		return profile?.display_name?.trim() || account.username;
	}
}
