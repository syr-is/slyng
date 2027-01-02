import {
	BadRequestException,
	Injectable,
	Optional,
	Logger,
	ForbiddenException,
	HttpException,
	NotFoundException
} from '@nestjs/common';
import { messageBody, type MessageChange } from '@slyng/key-trees';
import { RecordId } from 'surrealdb';
import {
	Permissions,
	WsOp,
	hasPermission,
	stringToRecordId,
	type ComponentRow,
	type Embed,
	type Encrypted,
	type MessageEdit,
	type MessageInteraction,
	type PermissionName,
	type MessageOrder,
	type PollResults,
	type ReactionSummary
} from '@slyng/types';
import { IdentityAliasRepository } from '../idp/identity-alias.repository';
import { signedBy } from '../common/acting';
import { MissingPermission } from '../auth/missing-permission';
import { EncryptionService } from '../encryption/encryption.service';
import { ThreadService } from '../thread/thread.service';
import { newId } from '../common/new-id';
import { GrantsService, type Accepted, type Doing } from '../grants/grants.service';
import { markOf } from '../grants/mark-of';
import type { Sign } from '../grants/signing.service';
import { NotificationService } from '../notification/notification.service';
import { EmbedService } from '../embed/embed.service';
import { ChatGateway } from '../gateway/chat.gateway';
import {
	ChannelParticipantRepository,
	ChannelRepository,
	ChannelReadStateRepository,
	isAccepted,
	type ChannelRow
} from '../channel/channel.repository';
import { ServerMemberRepository } from '../server/server.repository';
import { UserRepository } from '../auth/user.repository';
import { RoleService } from '../role/role.service';
import { DmRequestService } from '../relation/dm-request.service';
import { UserBlockRepository } from '../relation/relation.repository';
import { AuditLogService } from '../audit-log/audit-log.service';
import {
	MessageRepository,
	MessageReactionRepository,
	PinnedMessageRepository,
	PollVoteRepository,
	type PollRow,
	type PollVoteRow,
	type MessageReactionRow,
	type MessageRow,
	type MessageSearchFilters
} from './message.repository';
import { MessageMarksService } from './message-marks.service';
import { cursorToPlace, placeToCursor, searchPage } from './message-search';
import { countVotes } from './poll-results';
import { SlowMode } from './slow-mode';
import { reactionId, summariseReactions } from './reactions';

export interface MessageSearch extends MessageSearchFilters {
	/** Only in these. */
	channels?: string[];
	since?: Date;
	until?: Date;
	order?: MessageOrder;
	/** Where the page before this one ended. */
	cursor?: string;
	limit?: number;
	offset?: number;
	/** A search that takes long may stop before the page is full. */
	partial?: boolean;
}

@Injectable()
export class MessageService {
	private readonly slowMode = new SlowMode();
	private readonly logger = new Logger(MessageService.name);

	constructor(
		private readonly messages: MessageRepository,
		private readonly reactions: MessageReactionRepository,
		private readonly votes: PollVoteRepository,
		private readonly pins: PinnedMessageRepository,
		private readonly channels: ChannelRepository,
		private readonly readStates: ChannelReadStateRepository,
		private readonly members: ServerMemberRepository,
		private readonly users: UserRepository,
		private readonly roleService: RoleService,
		private readonly requests: DmRequestService,
		private readonly audit: AuditLogService,
		private readonly notifications: NotificationService,
		private readonly threads: ThreadService,
		private readonly encryption: EncryptionService,
		private readonly aliases: IdentityAliasRepository,
		private readonly marks: MessageMarksService,
		private readonly participants: ChannelParticipantRepository,
		private readonly grants: GrantsService,
		private readonly blocks: UserBlockRepository,
		@Optional() private readonly embedService?: EmbedService,
		@Optional() private readonly gateway?: ChatGateway
	) {}

	/**
	 * Mask a message row for a caller who lacks `VIEW_REMOVED_MESSAGES`.
	 * Only applies when the message is soft-deleted. Keeps id, sender,
	 * timestamps, and the `deleted*` fields so the UI can render a
	 * placeholder. Drops user-visible content + attachments + embeds.
	 */
	private maskIfDeleted<T extends Record<string, any>>(row: T, reveal: boolean): T {
		if (!row?.deleted) return row;
		if (reveal) return row;
		return {
			...row,
			content: '',
			encrypted: undefined,
			attachments: [],
			embeds: [],
			components: undefined,
			reactions: [],
			poll: undefined,
			poll_results: undefined
		} as T;
	}

	private async canRevealRemoved(
		userId: string | undefined,
		serverId: string | null,
		channelId?: string
	): Promise<boolean> {
		if (!userId || !serverId) return false;
		return this.roleService.hasPermission(
			userId,
			serverId,
			Permissions.VIEW_REMOVED_MESSAGES,
			channelId
		);
	}

	private async getServerIdForChannel(channelRef: RecordId | string): Promise<string | null> {
		const channel = await this.channels.findById(channelRef as any);
		if (!channel) return null;
		const sid = channel.server_id;
		return sid ? stringToRecordId.encode(sid) : null;
	}

	/**
	 * Attach `sender_instance_url` to each message so clients can resolve the
	 * sender's profile directly from their syr instance. No profile data is
	 * stored or returned by slyng itself.
	 */
	private async enrich<T extends { id?: unknown; sender_id?: string; poll?: unknown }>(
		msgs: T[]
	): Promise<(T & { sender_instance_url?: string; poll_results?: PollResults })[]> {
		if (!msgs.length) return msgs as any;
		const dids = [...new Set(msgs.map((m) => m.sender_id).filter(Boolean) as string[])];
		const users = await this.users.findMany();
		const instanceByDid = new Map<string, string>(
			users
				.filter((u) => dids.includes(u.did as string))
				.map((u) => [u.did as string, u.syr_instance_url as string])
		);
		const votes = await this.votesFor(msgs);
		const threads = await this.threads.startedFrom(msgs.map((m) => m.id as RecordId));
		return msgs.map((m) => ({
			...m,
			sender_instance_url: m.sender_id ? instanceByDid.get(m.sender_id) : undefined,
			thread: threads.get(stringToRecordId.encode(m.id as RecordId)),
			...(m.poll
				? {
						poll_results: countVotes(
							m.poll as PollRow,
							votes.get(stringToRecordId.encode(m.id as RecordId)) ?? []
						)
					}
				: {})
		}));
	}

	private async votesFor(
		msgs: { id?: unknown; poll?: unknown }[]
	): Promise<Map<string, PollVoteRow[]>> {
		const refs = msgs.filter((m) => m.poll).map((m) => m.id as RecordId);
		const out = new Map<string, PollVoteRow[]>();
		for (const vote of await this.votes.findForMessages(refs)) {
			const id = stringToRecordId.encode(vote.message_id);
			out.set(id, [...(out.get(id) ?? []), vote]);
		}
		return out;
	}

	/**
	 * Moderation-view helper: paginated messages by one sender across every
	 * channel in the server, newest first. Includes `channel_name` on each row
	 * so the UI doesn't have to look it up separately.
	 */
	async findBySender(
		serverId: string,
		senderId: string,
		options: { limit?: number; offset?: number; before?: string; q?: string } = {},
		actorUserId?: string
	): Promise<{ items: any[]; total: number }> {
		const limit = Math.min(options.limit ?? 50, 200);
		const offset = options.offset ?? 0;
		const serverRef = stringToRecordId.decode(serverId);

		const channels = await this.channels.findMany({ server_id: serverRef });
		if (!channels.length) return { items: [], total: 0 };

		const channelIds = channels.map((c) => c.id as RecordId);
		const nameByChannel = new Map<string, string>(
			channels.map((c) => [stringToRecordId.encode(c.id as RecordId), c.name as string])
		);

		const allRows = await this.messages.findBySenderInChannels(channelIds, senderId, {
			before: options.before ? new Date(options.before) : undefined,
			q: options.q
		});
		const total = allRows.length;
		const pageRows = allRows.slice(offset, offset + limit);

		const enriched = await this.enrich(pageRows);
		const reveal = await this.canRevealRemoved(actorUserId, serverId);
		const withChannel = enriched.map((m) => {
			const row = this.maskIfDeleted(m as any, reveal);
			return {
				...row,
				channel_name: nameByChannel.get(stringToRecordId.encode(row.channel_id as RecordId)) ?? null
			};
		});
		return { items: withChannel, total };
	}

	/**
	 * Trash view: paginated soft-deleted messages across every channel in the
	 * server. Callers hold `VIEW_TRASH` (enforced at the route) so content is
	 * returned raw — masking is for regular readers, not trash operators.
	 * Includes `channel_name` on each row for the UI.
	 */
	async findTrashedInServer(
		serverId: string,
		options: {
			limit?: number;
			offset?: number;
			q?: string;
			before?: string;
			sender_id?: string;
			deleted_by?: string;
			since?: Date;
			until?: Date;
		} = {}
	): Promise<{ items: any[]; total: number }> {
		const limit = Math.min(options.limit ?? 50, 200);
		const offset = options.offset ?? 0;
		const serverRef = stringToRecordId.decode(serverId);

		// Include trashed channels too — a soft-deleted message inside a live
		// channel AND a message inside a soft-deleted channel are both valid
		// trash targets. Restore of the message is independent of the channel's
		// state; hard-delete tears down the message row only.
		const channels = await this.channels.findMany({ server_id: serverRef });
		if (!channels.length) return { items: [], total: 0 };

		const channelIds = channels.map((c) => c.id as RecordId);
		const nameByChannel = new Map<string, string>(
			channels.map((c) => [stringToRecordId.encode(c.id as RecordId), c.name as string])
		);

		const allRows = await this.messages.findTrashedInChannels(channelIds, {
			before: options.before ? new Date(options.before) : undefined,
			q: options.q,
			sender_id: options.sender_id,
			deleted_by: options.deleted_by,
			since: options.since,
			until: options.until
		});
		const total = allRows.length;
		const pageRows = allRows.slice(offset, offset + limit);

		const enriched = await this.enrich(pageRows);
		const withChannel = enriched.map((m) => ({
			...m,
			channel_name: nameByChannel.get(stringToRecordId.encode(m.channel_id as RecordId)) ?? null
		}));
		return { items: withChannel, total };
	}

	/**
	 * Search the channels of a server that the actor can read, and the threads
	 * in them. Who may read what is settled once, before looking at messages.
	 */
	async searchInServer(serverId: string, actorUserId: string, search: MessageSearch) {
		const tree = await this.roleService.buildPermissionTree(actorUserId, serverId);
		const readable = new Set(
			[...tree.uncategorized, ...tree.categories.flatMap((c) => c.channels)]
				.filter((c) => c.can_view)
				.map((c) => c.id)
		);
		// Narrowed to some channels, or threads, but only ones the actor can read.
		const wanted = search.channels?.length
			? search.channels.filter((id) => id.startsWith('channel:'))
			: [...readable];
		const channels = (await this.channels.findByIds(wanted)).filter(
			(c) => !c.deleted && readable.has(stringToRecordId.encode(c.parent_id ?? c.id))
		);
		const known = new Set(channels.map((c) => stringToRecordId.encode(c.id)));
		const threads = (await this.channels.findThreadsOf(channels.map((c) => c.id))).filter(
			(c) => !known.has(stringToRecordId.encode(c.id))
		);
		return this.search([...channels, ...threads], search);
	}

	/** Search one conversation. What is encrypted in it stays out: only its people can read that. */
	async searchInConversation(channelId: string, actorUserId: string, search: MessageSearch) {
		const channel = await this.channels.findById(channelId);
		const side = await this.participants.findOne({
			channel_id: stringToRecordId.decode(channelId),
			user_id: actorUserId
		});
		if (!channel || !side) throw new BadRequestException('Search the server instead');
		if (!isAccepted(side)) throw new ForbiddenException('Accept the message request first');
		return this.search([channel], search);
	}

	private async search(channels: ChannelRow[], search: MessageSearch) {
		const { since, until, cursor, order = 'newest', partial, ...filters } = search;
		const limit = Math.min(Math.max(search.limit ?? 25, 1), 50);
		// Bots and older apps still ask for pages by number.
		const offset = cursor ? 0 : Math.max(search.offset ?? 0, 0);
		const after = cursor ? cursorToPlace(cursor) : undefined;
		if (after === null) throw new BadRequestException('That cursor is not valid');

		const made = Math.min(...channels.map((c) => new Date(c.created_at).getTime()));
		const first = Math.max(made, since?.getTime() ?? 0);
		const last = Math.min(Date.now(), until?.getTime() ?? Infinity);
		const { rows, next } = !channels.length
			? { rows: [] }
			: await searchPage({
					read: (stretch) => {
						const [from, to] = [stretch.after.at, stretch.end]
							.map((date) => date.getTime())
							.sort((a, b) => a - b);
						// Leaves out channels that were quiet, with a minute to spare as this
						// is noted after the message.
						const active = channels.filter(
							(c) =>
								new Date(c.created_at).getTime() <= to &&
								(!c.last_message_at || new Date(c.last_message_at).getTime() + 60_000 >= from)
						);
						const refs = active.map((c) => c.id);
						return this.messages.searchStretch(refs, filters, stretch, order);
					},
					matches: async (row) => {
						if (row.kinds) return true;
						const { kinds, from_bot } = await this.marks.of(row);
						return (
							(!filters.has?.length || filters.has.some((kind) => kinds.includes(kind))) &&
							(!filters.author || from_bot === (filters.author === 'bots'))
						);
					},
					first: new Date(first),
					last: new Date(last),
					order,
					after,
					limit: offset + limit,
					partial
				});

		const names = new Map(channels.map((c) => [stringToRecordId.encode(c.id), c.name ?? null]));
		const items = (await this.enrich(rows.slice(offset))).map((m) => ({
			...m,
			channel_name: names.get(stringToRecordId.encode(m.channel_id)) ?? null
		}));
		return {
			items,
			...(next ? { next: placeToCursor(next), reached: next.at } : {}),
			// Older apps offer more while they have fewer than this. Counting them all
			// would mean reading every message.
			total: rows.length + (next ? 1 : 0)
		};
	}

	/**
	 * Global mention inbox: the most recent non-deleted messages that mention
	 * the actor (directly or via `@everyone`) across every channel they can read
	 * in *every* server they belong to, newest first. Own messages excluded.
	 * Bounded to the latest 500 candidates. Each row carries `channel_name` +
	 * `server_id` so the inbox can group + jump.
	 */
	async findAllMentionsForUser(
		actorUserId: string,
		options: { limit?: number; offset?: number } = {}
	): Promise<{ items: any[]; total: number }> {
		const limit = Math.min(options.limit ?? 25, 50);
		const offset = options.offset ?? 0;

		const memberships = await this.members.findMany({ user_id: actorUserId });
		const serverIds = [
			...new Set(memberships.map((m) => stringToRecordId.encode(m.server_id as RecordId)))
		];
		if (!serverIds.length) return { items: [], total: 0 };

		const nameByChannel = new Map<string, string>();
		const serverByChannel = new Map<string, string>();
		const channelRefs: RecordId[] = [];
		for (const sid of serverIds) {
			const tree = await this.roleService.buildPermissionTree(actorUserId, sid);
			const readable = [
				...tree.uncategorized,
				...tree.categories.flatMap((c) => c.channels)
			].filter((c) => c.can_view);
			for (const c of readable) {
				nameByChannel.set(c.id, c.name);
				serverByChannel.set(c.id, sid);
				channelRefs.push(stringToRecordId.decode(c.id as string));
			}
		}
		if (!channelRefs.length) return { items: [], total: 0 };
		for (const thread of await this.channels.findThreadsOf(channelRefs)) {
			const id = stringToRecordId.encode(thread.id);
			nameByChannel.set(id, thread.name ?? '');
			serverByChannel.set(id, stringToRecordId.encode(thread.server_id as RecordId));
			channelRefs.push(thread.id);
		}

		const blocked = new Set(await this.blocks.eitherWay(actorUserId));
		const mentioning = await this.messages.findMentioning(
			channelRefs,
			actorUserId,
			MessageService.MENTION_INBOX_CANDIDATES
		);
		const allRows = mentioning.filter((m) => !blocked.has(m.sender_id));
		const total = allRows.length;
		const pageRows = allRows.slice(offset, offset + limit);

		const enriched = await this.enrich(pageRows);
		const withChannel = enriched.map((m) => {
			const cid = stringToRecordId.encode(m.channel_id as RecordId);
			return {
				...m,
				channel_name: nameByChannel.get(cid) ?? null,
				server_id: serverByChannel.get(cid) ?? null
			};
		});
		return { items: withChannel, total };
	}

	/**
	 * Upper bound on rows the mention inbox considers. Deliberately a cap, not
	 * true pagination — past this the older mentions are simply not reachable
	 * from the inbox.
	 */
	private static readonly MENTION_INBOX_CANDIDATES = 500;

	private static readonly MENTION_RE = /<@([^\s<>]+)>/g;

	/** Extract raw `<@did>` / `<@everyone>` tokens from message content. */
	private parseRawMentions(content: string): { dids: string[]; everyone: boolean } {
		const dids = new Set<string>();
		let everyone = false;
		let m: RegExpExecArray | null;
		MessageService.MENTION_RE.lastIndex = 0;
		while ((m = MessageService.MENTION_RE.exec(content)) !== null) {
			if (m[1] === 'everyone') everyone = true;
			else if (m[1].startsWith('did:')) dids.add(this.aliases.current(m[1]));
		}
		return { dids: [...dids], everyone };
	}

	/**
	 * Resolve a message's content into the validated mention set: the field
	 * stored on the row (drives inbox + search) and the recipient DIDs to
	 * notify. `@everyone` is only honoured when the author holds
	 * MENTION_EVERYONE; every recipient must actually be able to READ the
	 * channel so nobody gets a mention badge on a channel they can't open.
	 */
	private async resolveMentions(
		content: string,
		senderId: string,
		serverId: string,
		channelId: string
	): Promise<{ mentions: string[]; recipients: string[]; missing?: PermissionName }> {
		const raw = this.parseRawMentions(content);
		// Written out it notifies nobody, but whoever may not do it won't know why.
		const asksEveryone = raw.everyone || /(^|\s)@everyone\b/.test(content);
		if (!raw.dids.length && !asksEveryone) return { mentions: [], recipients: [] };

		const members = await this.members.findMany({ server_id: stringToRecordId.decode(serverId) });
		const memberDids = new Set(members.map((mm) => mm.user_id as string));
		for (const did of await this.blocks.eitherWay(senderId)) memberDids.delete(did);

		const canRead = (did: string) =>
			this.roleService.hasPermission(did, serverId, Permissions.READ_MESSAGES, channelId);

		const explicit: string[] = [];
		for (const did of raw.dids) {
			if (did === senderId || !memberDids.has(did)) continue;
			if (await canRead(did)) explicit.push(did);
		}

		let everyoneOk = false;
		if (asksEveryone) {
			everyoneOk = await this.roleService.hasPermission(
				senderId,
				serverId,
				Permissions.MENTION_EVERYONE,
				channelId
			);
		}

		const mentions = [...explicit];
		if (raw.everyone && everyoneOk) mentions.push('everyone');

		const recipients = new Set(explicit);
		if (raw.everyone && everyoneOk) {
			for (const did of memberDids) {
				if (did === senderId) continue;
				if (await canRead(did)) recipients.add(did);
			}
		}
		return {
			mentions,
			recipients: [...recipients],
			missing: asksEveryone && !everyoneOk ? 'MENTION_EVERYONE' : undefined
		};
	}

	/** Bump a recipient's per-channel mention badge (read-state upsert). */
	private async incrementReadStateMention(userId: string, channelRef: RecordId): Promise<void> {
		const existing = await this.readStates.findOne({ user_id: userId, channel_id: channelRef });
		const now = new Date();
		if (existing) {
			await this.readStates.merge(existing.id, {
				mention_count: (existing.mention_count ?? 0) + 1,
				updated_at: now
			});
		} else {
			await this.readStates.create({
				user_id: userId,
				channel_id: channelRef,
				mention_count: 1,
				created_at: now,
				updated_at: now
			});
		}
	}

	/**
	 * Fan a fresh mention out to each recipient: bump their persistent badge
	 * (restored on READY) and push a live MENTION_ADD so the inbox + count
	 * update without a reload (AI.md rule 1). Fire-and-forget.
	 */
	private async notifyMentions(
		recipients: string[],
		channelId: string,
		channelRef: RecordId,
		serverId: string,
		message: unknown,
		channelName: string | null
	): Promise<void> {
		await Promise.all(
			recipients.map(async (did) => {
				try {
					await this.incrementReadStateMention(did, channelRef);
				} catch (err) {
					this.logger.warn(`mention badge bump failed for ${did}: ${err}`);
				}
				this.gateway?.emitToUser(did, {
					op: WsOp.MENTION_ADD,
					d: { message, channel_id: channelId, channel_name: channelName, server_id: serverId }
				});
			})
		);
	}

	/**
	 * Quick totals for the moderation view header. Counts + min/max timestamps
	 * of a user's messages in every channel of the server.
	 */
	async statsForSender(serverId: string, senderId: string) {
		const serverRef = stringToRecordId.decode(serverId);
		const channels = await this.channels.findMany({ server_id: serverRef });
		if (!channels.length) {
			return { total: 0, first_at: null, last_at: null, per_channel: [] };
		}
		const channelIds = channels.map((c) => c.id as RecordId);

		const stats = await this.messages.statsForSenderInChannels(channelIds, senderId);
		const nameByChannel = new Map<string, string>(
			channels.map((c) => [stringToRecordId.encode(c.id as RecordId), c.name as string])
		);

		return {
			total: stats.total,
			first_at: stats.first_at,
			last_at: stats.last_at,
			per_channel: stats.per_channel
				.map((r) => {
					const cid = stringToRecordId.encode(r.channel_id);
					return { channel_id: cid, channel_name: nameByChannel.get(cid) ?? null, count: r.count };
				})
				.sort((a, b) => b.count - a.count)
		};
	}

	/** One message, as this person may see it. */
	async findOne(channelId: string, messageId: string, actorUserId: string) {
		const row = await this.messages.findById(messageId);
		if (!row || row.deleted || stringToRecordId.encode(row.channel_id) !== channelId) {
			throw new NotFoundException('Message not found');
		}
		const [message] = await this.forViewer(await this.enrich([row]), actorUserId);
		return message;
	}

	/** A place in a channel's history: a time, or one of its messages. */
	private async moment(channelId: string, at?: string): Promise<Date | undefined> {
		if (!at) return undefined;
		if (!at.startsWith('message:')) {
			const date = new Date(at);
			if (isNaN(date.getTime())) throw new BadRequestException('Use a message id or a time');
			return date;
		}
		const message = await this.messages.findById(at);
		if (!message || stringToRecordId.encode(message.channel_id) !== channelId) {
			throw new NotFoundException('Message not found');
		}
		return new Date(message.created_at);
	}

	async findByChannel(
		channelId: string,
		options: { before?: string; after?: string; limit?: number; includeDeleted?: boolean } = {},
		actorUserId?: string
	) {
		const limit = Math.min(options.limit || 50, 100);
		const channelRef = stringToRecordId.decode(channelId);

		// Viewer-aware deletion filter.
		// Callers who lack VIEW_REMOVED_MESSAGES, OR callers who have it but
		// didn't request include_deleted, don't get deleted rows at all — the
		// timeline looks seamless (Block 13). Masking preserved only for
		// privileged callers when they explicitly pass include_deleted.
		const serverId = await this.getServerIdForChannel(channelRef);
		const reveal = await this.canRevealRemoved(actorUserId, serverId, channelId);
		const all = await this.messages.findByChannelBefore(channelRef, {
			before: await this.moment(channelId, options.before),
			after: await this.moment(channelId, options.after),
			limit,
			includeDeleted: !!options.includeDeleted && reveal
		});
		const enriched = await this.forViewer(await this.enrich(all), actorUserId);
		// Even when includeDeleted is true for a privileged caller, run through
		// maskIfDeleted as a no-op safety (reveal=true means no mask). Cheap.
		const masked = enriched.map((m) => this.maskIfDeleted(m as any, reveal));
		return masked.reverse();
	}

	async create(
		channelId: string,
		senderId: string,
		content: string,
		replyTo: string[] = [],
		attachments: Array<{
			url: string;
			filename: string;
			mime_type: string;
			size: number;
			width?: number;
			height?: number;
		}> = [],
		{
			fromWebhook = false,
			sign,
			...extra
		}: {
			poll?: PollRow;
			encrypted?: Encrypted;
			fromWebhook?: boolean;
			embeds?: Embed[];
			components?: ComponentRow[];
			interaction?: MessageInteraction;
			sign?: Sign;
		} = {}
	) {
		const now = new Date();
		const channelRef = stringToRecordId.decode(channelId);

		// Groups need no such check: people only join them through friends.
		const channel = await this.channels.findById(channelRef as any);
		if (channel?.type === 'direct') await this.requests.admit(channel, senderId);
		if (channel?.type === 'dashboard') {
			throw new BadRequestException("You can't write in a dashboard channel");
		}

		await this.encryption.checkMessage(channel, senderId, extra.encrypted);
		if (extra.encrypted && extra.encrypted.kind !== 'message') {
			throw new BadRequestException('This is an edit, not a message');
		}

		const { previews } = await this.checkParts(fromWebhook ? null : channel, senderId, {
			attachments,
			embeds: extra.embeds
		});

		const signed = await sign?.({
			...about(channel, channelId),
			body: messageBody({ content, reply_to: replyTo, attachments, ...extra })
		});

		// Someone asked for an answer, so a bot doesn't have to wait with it.
		if (!fromWebhook && !extra.interaction)
			await this.enforceSlowMode(channel, channelId, senderId);

		// Dedupe, cap at 5, decode each into a RecordId reference
		const seen = new Set<string>();
		const replyRefs: RecordId[] = [];
		for (const id of replyTo) {
			if (!id || seen.has(id)) continue;
			seen.add(id);
			replyRefs.push(stringToRecordId.decode(id));
			if (replyRefs.length >= 5) break;
		}

		// Resolve mentions before the write so the validated set is stored on the
		// row (drives inbox + `mentions:` search). Only server channels — DM
		// mentions aren't a concept here.
		const serverIdForCh =
			channel && channel.type !== 'direct' ? await this.getServerIdForChannel(channelRef) : null;
		const { mentions, recipients, missing } = serverIdForCh
			? await this.resolveMentions(content, senderId, serverIdForCh, channelId)
			: { mentions: [], recipients: [] };

		const row = {
			channel_id: channelRef,
			sender_id: senderId,
			type: 'text',
			content,
			attachments,
			...extra,
			...(fromWebhook ? {} : signedBy()),
			embeds: extra.embeds ?? [],
			mentions,
			pinned: false,
			reply_to: replyRefs,
			...markOf(signed),
			created_at: now,
			updated_at: now
		};
		const id = new RecordId('message', newId());
		const message = await this.messages.createWithId(
			id,
			{ ...row, ...(await this.marks.of(row)) },
			await this.grants.alongside(signed, stringToRecordId.encode(id))
		);

		await this.channels.merge(channelRef, { last_message_at: now });
		if (channel?.type === 'direct') await this.requests.sent(channel, senderId);
		if (channel?.type === 'thread') await this.threads.messageSent(channel, senderId, recipients);

		const [enriched] = await this.enrich([message]);

		if (this.gateway) {
			this.gateway.emitToChannel(channelId, { op: WsOp.MESSAGE_CREATE, d: enriched });
		}

		if (recipients.length && serverIdForCh) {
			void this.notifyMentions(
				recipients,
				channelId,
				channelRef,
				serverIdForCh,
				enriched,
				(channel as any)?.name ?? null
			);
		}

		if (channel) this.notifications.messageSent(message, channel, recipients);

		if (this.embedService && previews && !extra.embeds?.length) {
			this.embedService
				.resolveFromContent(content)
				.then(async (embeds) => {
					// Meanwhile a bot may have put its own there.
					const now = embeds.length > 0 ? await this.messages.findById(message.id) : null;
					if (now && !now.deleted && !now.embeds?.length) {
						const updated = await this.messages.merge(message.id as RecordId, {
							embeds,
							...(await this.marks.of({ ...now, embeds })),
							updated_at: new Date()
						});
						const [updEnriched] = await this.enrich([updated]);
						this.gateway?.emitToChannel(channelId, { op: WsOp.MESSAGE_UPDATE, d: updEnriched });
					}
				})
				.catch(() => {});
		}

		// Only the sender is told that a part of it had no effect.
		return missing ? { ...enriched, missing } : enriched;
	}

	/**
	 * Files and embeds need permissions of their own in a server. Says whether
	 * links get a preview. Direct messages and webhooks, which pass no channel,
	 * have no such limits.
	 */
	async checkParts(
		channel: ChannelRow | null,
		senderId: string,
		{ attachments, embeds }: { attachments?: unknown[]; embeds?: unknown[] }
	): Promise<{ previews: boolean }> {
		if (!channel?.server_id) return { previews: true };
		const held = await this.roleService.computePermissions(
			senderId,
			stringToRecordId.encode(channel.server_id),
			stringToRecordId.encode(channel.id)
		);
		if (attachments?.length && !hasPermission(held, Permissions.ATTACH_FILES)) {
			throw new MissingPermission('ATTACH_FILES');
		}
		const previews = hasPermission(held, Permissions.EMBED_LINKS);
		if (embeds?.length && !previews) throw new MissingPermission('EMBED_LINKS');
		return { previews };
	}

	/** Moderators are exempt, so they can still talk people down. */
	private async enforceSlowMode(channel: ChannelRow | null, channelId: string, senderId: string) {
		// A thread is no way around its channel's slow mode.
		const limited = channel?.parent_id ? await this.channels.findById(channel.parent_id) : channel;
		const seconds = limited?.slow_mode_seconds;
		if (!channel?.server_id || !seconds) return;
		const serverId = stringToRecordId.encode(channel.server_id);
		const perms = await this.roleService.computePermissions(senderId, serverId, channelId);
		if (
			hasPermission(perms, Permissions.MANAGE_MESSAGES) ||
			hasPermission(perms, Permissions.MANAGE_CHANNELS)
		) {
			return;
		}
		const wait = await this.slowMode.claim(channelId, senderId, seconds, async () => {
			const [last] = await this.messages.findMany(
				{ channel_id: channel.id, sender_id: senderId },
				{ sort: { field: 'created_at', order: 'desc' }, limit: 1 }
			);
			return last ? new Date(last.created_at) : null;
		});
		if (wait > 0) {
			throw new HttpException(
				{ message: `Slow mode is on. Try again in ${wait}s.`, retry_after: wait },
				429
			);
		}
	}

	async update(
		messageId: string,
		senderId: string,
		{
			content,
			encrypted,
			embeds,
			components
		}: MessageEdit & { embeds?: Embed[]; components?: ComponentRow[] },
		sign?: Sign
	) {
		const existing = await this.messages.findById(messageId);
		if (!existing) throw new Error('Message not found');
		if (existing.sender_id !== senderId) throw new Error("Cannot edit others' messages");
		// Votes were cast on the question as it stood.
		if (existing.poll) throw new Error('Polls cannot be edited');

		const channel = await this.channels.findById(existing.channel_id);
		if (channel?.type === 'direct') await this.requests.admitEdit(channel, senderId);
		await this.encryption.checkMessage(channel, senderId, encrypted);
		const original = existing.encrypted?.id;
		if (encrypted && (encrypted.kind !== 'edit' || (original && original !== encrypted.id))) {
			throw new Error('This is not an edit of that message');
		}

		if (
			embeds &&
			!embeds.length &&
			!existing.attachments?.length &&
			!(content ?? existing.content).trim()
		) {
			throw new BadRequestException('That would leave the message empty');
		}
		await this.checkParts(channel, senderId, { embeds });
		const signed = await sign?.({
			...about(channel, stringToRecordId.encode(existing.channel_id), messageId),
			body: messageBody(
				{ content, encrypted, embeds, components },
				{ edits: existing.action_id ?? null }
			)
		});

		// Encrypting an older message takes all of it out of reach.
		const changes = encrypted
			? { content: '', encrypted, attachments: [], embeds: [], reply_to: [] }
			: {
					...(content === undefined ? {} : { content }),
					...(embeds ? { embeds } : {}),
					...(components ? { components } : {})
				};
		const updated = await this.messages.merge(
			messageId,
			{
				...changes,
				...(await this.marks.of({ ...existing, ...changes })),
				// A bot switching off its buttons is nothing to point out.
				...(content === undefined && !encrypted ? {} : { edited_at: new Date() }),
				// What signed the text before says nothing about this one.
				action_id: signed?.action_id,
				// Nor is it the bot's anymore, once the person wrote it anew.
				via_bot: markOf(signed).via_bot,
				updated_at: new Date()
			},
			await this.grants.alongside(signed, messageId)
		);
		if (existing.action_id) await this.grants.forgetSalts(messageId, signed?.action_id);
		const [enriched] = await this.enrich([updated]);

		if (this.gateway) {
			const chId = stringToRecordId.encode(existing.channel_id);
			this.gateway.emitToChannel(chId, { op: WsOp.MESSAGE_UPDATE, d: enriched });
		}
		return enriched;
	}

	async clearEmbeds(messageId: string, senderId: string) {
		const existing = await this.messages.findById(messageId);
		if (!existing) throw new Error('Message not found');
		if (existing.sender_id !== senderId) throw new Error('Only sender can remove embeds');

		const updated = await this.messages.merge(messageId, {
			embeds: [],
			...(await this.marks.of({ ...existing, embeds: [] })),
			updated_at: new Date()
		});
		const [enriched] = await this.enrich([updated]);

		if (this.gateway) {
			const chId = stringToRecordId.encode(existing.channel_id);
			this.gateway.emitToChannel(chId, { op: WsOp.MESSAGE_UPDATE, d: enriched });
		}
		return enriched;
	}

	async delete(messageId: string, actorUserId: string, sign?: Sign) {
		const existing = await this.messages.findById(messageId);
		if (!existing) throw new Error('Message not found');

		const chId = stringToRecordId.encode(existing.channel_id);
		const isOwn = existing.sender_id === actorUserId;
		const senderId = existing.sender_id as string;

		// Sender can always delete their own; otherwise need MANAGE_MESSAGES in the server.
		// Route-layer guard doesn't fit here (mixed identity) so the check stays inline.
		const serverId = await this.getServerIdForChannel(chId);
		if (!isOwn) {
			if (!serverId) throw new Error("Cannot delete others' messages");
			const held = await this.roleService.computePermissions(actorUserId, serverId, chId);
			// The same answer as for one that isn't there.
			if (!hasPermission(held, Permissions.READ_MESSAGES)) throw new Error('Message not found');
			if (!hasPermission(held, Permissions.MANAGE_MESSAGES)) {
				throw new MissingPermission('MANAGE_MESSAGES');
			}
		}

		const where = about({ server_id: serverId }, chId, messageId);
		const signed = await sign?.(
			isOwn
				? { ...where, body: { kind: 'delete' } }
				: moderating(where, 'delete', 'MANAGE_MESSAGES')
		);
		const now = new Date();
		await this.messages.merge(
			messageId,
			{
				deleted: true,
				deleted_at: now,
				deleted_by: actorUserId,
				updated_at: now
			},
			await this.grants.alongside(signed, messageId)
		);

		if (this.gateway && !serverId) {
			this.gateway.emitToChannel(chId, {
				op: WsOp.MESSAGE_DELETE,
				d: { id: messageId, channel_id: chId }
			});
		}
		if (this.gateway && serverId) {
			// Per-subscriber broadcast: privileged viewers get the full un-masked
			// row as MESSAGE_UPDATE (keeps the row visible + respects their local
			// `showRemoved` toggle). Everyone else gets a terminal MESSAGE_DELETE
			// — no leak of moderator identity, no "a deletion happened here"
			// signal in their WS stream. Seamless timeline for non-priv users.
			const subscribers = this.gateway.getChannelSubscribers(chId);
			if (subscribers.size > 0) {
				// Re-read can miss if the row was hard-deleted between the soft
				// delete and this broadcast; fall through to MESSAGE_DELETE only.
				const updated = await this.messages.findById(messageId);
				const [enriched] = updated ? await this.enrich([updated]) : [undefined];
				const deleteEvent = {
					op: WsOp.MESSAGE_DELETE,
					d: { id: messageId, channel_id: chId }
				};
				const updateEvent = { op: WsOp.MESSAGE_UPDATE, d: enriched };
				await Promise.all(
					[...subscribers].map(async (uid) => {
						const canReveal = await this.roleService.hasPermission(
							uid,
							serverId,
							Permissions.VIEW_REMOVED_MESSAGES,
							chId
						);
						this.gateway!.emitToUser(uid, canReveal ? updateEvent : deleteEvent);
					})
				);
			}
		}

		// Audit only when a moderator deletes someone else's message.
		// Self-delete is not audit-worthy (akin to an edit).
		if (!isOwn && serverId) {
			await this.audit.record({
				serverId,
				actorId: actorUserId,
				action: 'message_delete',
				signed,
				targetKind: 'message',
				targetId: messageId,
				targetUserId: senderId,
				channelId: chId,
				metadata: { channel_id: chId }
			});
		}
	}

	async restore(messageId: string, actorUserId: string, sign?: Sign) {
		const existing = await this.messages.findById(messageId);
		if (!existing) throw new Error('Message not found');
		if (!existing.deleted) throw new Error('Message is not in trash');

		const chId = stringToRecordId.encode(existing.channel_id);
		const serverId = await this.getServerIdForChannel(chId);
		const senderId = existing.sender_id as string;

		const where = about({ server_id: serverId }, chId, messageId);
		const signed = await sign?.(moderating(where, 'restore', 'VIEW_TRASH'));
		await this.messages.merge(
			messageId,
			{
				deleted: false,
				deleted_at: null,
				deleted_by: null,
				updated_at: new Date()
			},
			await this.grants.alongside(signed, messageId)
		);

		const restored = await this.messages.findById(messageId);
		if (!restored) throw new NotFoundException('Message not found after restore');
		const [enriched] = await this.enrich([restored]);

		if (this.gateway) {
			// Broadcast un-masked row so every client gets the content back.
			this.gateway.emitToChannel(chId, { op: WsOp.MESSAGE_UPDATE, d: enriched });
		}

		if (serverId) {
			await this.audit.record({
				serverId,
				actorId: actorUserId,
				action: 'message_restore',
				signed,
				targetKind: 'message',
				targetId: messageId,
				targetUserId: senderId,
				channelId: chId,
				metadata: { channel_id: chId }
			});
		}
		return enriched;
	}

	async hardDelete(messageId: string, actorUserId: string, sign?: Sign) {
		const existing = await this.messages.findById(messageId);
		if (!existing) throw new Error('Message not found');
		if (!existing.deleted) throw new Error('Message must be in trash before hard delete');

		const chId = stringToRecordId.encode(existing.channel_id);
		const serverId = await this.getServerIdForChannel(chId);
		const senderId = existing.sender_id as string;
		const contentLength = (existing.content as string | undefined)?.length ?? 0;

		const where = about({ server_id: serverId }, chId, messageId);
		const signed = await sign?.(moderating(where, 'delete_forever', 'HARD_DELETE'));
		const msgRef = stringToRecordId.decode(messageId);
		await Promise.all([
			this.reactions.deleteWhere({ message_id: msgRef }),
			this.votes.deleteWhere({ message_id: msgRef }),
			this.pins.deleteWhere({ message_id: msgRef })
		]);
		await this.messages.delete(messageId, await this.grants.alongside(signed, messageId));
		await this.grants.forgetSalts(messageId);

		if (this.gateway) {
			this.gateway.emitToChannel(chId, {
				op: WsOp.MESSAGE_DELETE,
				d: { id: messageId, channel_id: chId }
			});
		}

		if (serverId) {
			await this.audit.record({
				serverId,
				actorId: actorUserId,
				action: 'message_hard_delete',
				signed,
				targetKind: 'message',
				targetId: messageId,
				targetUserId: senderId,
				channelId: chId,
				metadata: { channel_id: chId, sender_id: senderId, content_length: contentLength }
			});
		}
	}

	/**
	 * Fill in reactions and the reader's own vote, as `viewerId` sees them. Kept out of
	 * `enrich` because `me` depends on the reader, so it must never go into a
	 * broadcast that many people receive.
	 */
	private async forViewer<T extends { id?: unknown; poll?: unknown }>(
		msgs: T[],
		viewerId: string | undefined
	): Promise<(T & { reactions: ReactionSummary[]; poll_mine?: string[] })[]> {
		const rows = await this.reactions.findForMessages(msgs.map((m) => m.id as RecordId));
		const byMessage = new Map<string, MessageReactionRow[]>();
		for (const row of rows) {
			const id = stringToRecordId.encode(row.message_id);
			const list = byMessage.get(id);
			if (list) list.push(row);
			else byMessage.set(id, [row]);
		}
		const votes = await this.votesFor(msgs);
		return msgs.map((m) => ({
			...m,
			...(m.poll
				? {
						poll_mine:
							votes
								.get(stringToRecordId.encode(m.id as RecordId))
								?.find((v) => v.user_id === viewerId)?.options ?? []
					}
				: {}),
			reactions: summariseReactions(
				byMessage.get(stringToRecordId.encode(m.id as RecordId)) ?? [],
				viewerId
			)
		}));
	}

	async addReaction(
		channelId: string,
		messageId: string,
		userId: string,
		kind: string,
		value: string,
		imageUrl?: string
	) {
		const now = new Date();
		const msgRef = stringToRecordId.decode(messageId);
		const mine = { message_id: msgRef, user_id: userId, value };
		if (await this.reactions.findOne(mine)) return;
		const channel = await this.channels.findById(channelId);
		if (channel?.type === 'direct') await this.requests.admitEdit(channel, userId);

		try {
			// The id is derived from (message, person, emoji), so two clicks
			// racing past the check above still can't store two rows.
			await this.reactions.createWithId(reactionId(messageId, userId, value), {
				...mine,
				channel_id: stringToRecordId.decode(channelId),
				kind,
				image_url: imageUrl ?? null,
				created_at: now,
				updated_at: now
			});
		} catch (err) {
			if (await this.reactions.findOne(mine)) return;
			throw err;
		}

		if (this.gateway) {
			this.gateway.emitToChannel(channelId, {
				op: WsOp.REACTION_ADD,
				d: {
					channel_id: channelId,
					message_id: messageId,
					user_id: userId,
					kind,
					value,
					image_url: imageUrl
				}
			});
		}
	}

	async removeReaction(channelId: string, messageId: string, userId: string, value: string) {
		const mine = { message_id: stringToRecordId.decode(messageId), user_id: userId, value };
		if (!(await this.reactions.findOne(mine))) return;
		await this.reactions.deleteWhere(mine);

		if (this.gateway) {
			this.gateway.emitToChannel(channelId, {
				op: WsOp.REACTION_REMOVE,
				d: { channel_id: channelId, message_id: messageId, user_id: userId, value }
			});
		}
	}

	async pin(channelId: string, messageId: string, pinnedBy: string, sign?: Sign) {
		// Permission enforced at route layer via `@RequirePermission('MANAGE_MESSAGES')`.
		const now = new Date();
		const channelRef = stringToRecordId.decode(channelId);
		const msgRef = stringToRecordId.decode(messageId);

		const message = await this.messages.findById(msgRef);
		if (!message || stringToRecordId.encode(message.channel_id) !== channelId) {
			throw new NotFoundException('Message not found');
		}
		const signed = await this.signPin('pin', channelId, messageId, sign);

		const pin = {
			channel_id: channelRef,
			message_id: msgRef,
			pinned_by: pinnedBy,
			pinned_at: now,
			created_at: now,
			updated_at: now
		};
		await this.messages.merge(msgRef, { pinned: true, updated_at: now }, [
			{ create: 'pinned_message', data: pin },
			...(await this.grants.alongside(signed, messageId))
		]);

		if (this.gateway) {
			this.gateway.emitToChannel(channelId, {
				op: WsOp.PIN_ADD,
				d: {
					message_id: messageId,
					channel_id: channelId,
					pinned_by: pinnedBy,
					pinned_at: now.toISOString()
				}
			});
		}
	}

	async unpin(channelId: string, messageId: string, actorUserId: string, sign?: Sign) {
		// Permission enforced at route layer via `@RequirePermission('MANAGE_MESSAGES')`.
		const channelRef = stringToRecordId.decode(channelId);
		const msgRef = stringToRecordId.decode(messageId);

		const signed = await this.signPin('unpin', channelId, messageId, sign);
		await this.pins.deleteWhere({ channel_id: channelRef, message_id: msgRef });
		await this.messages.merge(
			msgRef,
			{ pinned: false, updated_at: new Date() },
			await this.grants.alongside(signed, messageId)
		);

		if (this.gateway) {
			this.gateway.emitToChannel(channelId, {
				op: WsOp.PIN_REMOVE,
				d: { message_id: messageId, channel_id: channelId }
			});
		}
	}

	private async signPin(
		kind: 'pin' | 'unpin',
		channelId: string,
		messageId: string,
		sign?: Sign
	): Promise<Accepted | null | undefined> {
		if (!sign) return null;
		const channel = await this.channels.findById(channelId);
		return sign(moderating(about(channel, channelId, messageId), kind, 'MANAGE_MESSAGES'));
	}

	async findPinned(
		channelId: string,
		options: { includeDeleted?: boolean } = {},
		actorUserId?: string
	) {
		const channelRef = stringToRecordId.decode(channelId);
		const pins = await this.pins.findMany(
			{ channel_id: channelRef },
			{ sort: { field: 'pinned_at', order: 'desc' } }
		);
		if (!pins.length) return [];

		const messageIds = pins.map((p) => p.message_id as RecordId);
		const messages = await this.messages.findByIds(messageIds);

		// Same viewer-aware filter as findByChannel.
		const serverId = await this.getServerIdForChannel(channelRef);
		const reveal = await this.canRevealRemoved(actorUserId, serverId, channelId);
		const includeDeleted = !!options.includeDeleted && reveal;
		const filtered = includeDeleted ? messages : messages.filter((m) => !m.deleted);
		const seen = await this.forViewer(await this.enrich(filtered), actorUserId);
		return seen.map((m) => this.maskIfDeleted(m as any, reveal));
	}
}

/** What an action on a message is called, and where it happens. */
function about(
	channel: { server_id?: RecordId | string | null } | null,
	channelId: string,
	message?: string
): Pick<Doing, 'action' | 'target'> {
	const at = channel?.server_id;
	const server = at instanceof RecordId ? stringToRecordId.encode(at) : at;
	return {
		action: server ? 'messages.send' : 'dms.send',
		target: { ...(server && { server }), channel: channelId, ...(message && { message }) }
	};
}

/** The same for what moderators do to it. */
const moderating = (
	{ target }: Pick<Doing, 'target'>,
	kind: MessageChange,
	permission: PermissionName
): Doing => ({ action: 'messages.moderate', target, body: { kind }, permission });
