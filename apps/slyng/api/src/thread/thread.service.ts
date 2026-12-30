import {
	BadRequestException,
	ConflictException,
	ForbiddenException,
	Injectable,
	NotFoundException
} from '@nestjs/common';
import { RecordId } from 'surrealdb';
import {
	isArchived,
	Permissions,
	stringToRecordId,
	THREAD_QUIET_DAYS,
	WsOp,
	type CreateThread,
	type Thread,
	type ThreadView,
	type UpdateThread
} from '@slyng/types';
import { AuditLogService } from '../audit-log/audit-log.service';
import { MemberAccessService } from '../auth/member-access.service';
import {
	ChannelRepository,
	ThreadFollowRepository,
	type ChannelRow,
	type ThreadFollowRow
} from '../channel/channel.repository';
import { ChatGateway } from '../gateway/chat.gateway';
import { MessageRepository } from '../message/message.repository';
import { RoleService } from '../role/role.service';

const quietFrom = (now: Date) => new Date(now.getTime() + THREAD_QUIET_DAYS * 24 * 60 * 60 * 1000);
const iso = (date: Date | string) => new Date(date).toISOString();

/**
 * A thread is a channel with a parent. Messages, reactions, pins and
 * notifications treat it like any other channel, and permission checks answer
 * for its parent.
 */
@Injectable()
export class ThreadService {
	constructor(
		private readonly channels: ChannelRepository,
		private readonly follows: ThreadFollowRepository,
		private readonly messages: MessageRepository,
		private readonly roles: RoleService,
		private readonly access: MemberAccessService,
		private readonly audit: AuditLogService,
		private readonly gateway: ChatGateway
	) {}

	async create(parentId: string, actor: string, input: CreateThread): Promise<ThreadView> {
		const parent = await this.channels.findById(parentId);
		if (!parent?.server_id || parent.deleted || parent.type !== 'text') {
			throw new BadRequestException('Threads can only be started in text channels');
		}
		const root = await this.messages.findById(input.message_id);
		if (!root || root.deleted || stringToRecordId.encode(root.channel_id) !== parentId) {
			throw new NotFoundException('Message not found');
		}
		// Named after its message, so two people starting one at once can't make two.
		const id = new RecordId('channel', `thread_${String(root.id.id)}`);
		if (await this.channels.findById(id)) {
			throw new ConflictException('This message already has a thread');
		}
		const now = new Date();
		const row = await this.channels.createWithId(id, {
			type: 'thread',
			server_id: parent.server_id,
			parent_id: parent.id,
			root_message_id: root.id,
			name: input.name,
			created_by: actor,
			active_until: quietFrom(now),
			deleted: false,
			created_at: now,
			updated_at: now
		});
		await this.follows.follow(id, actor, now);
		await this.follows.follow(id, root.sender_id);
		await this.record(row, actor, 'thread_create');
		await this.announce(row);
		await this.tellFollowers(row, [actor, root.sender_id]);
		return this.view(row, actor);
	}

	/** Its author, and moderators, can rename or archive. Anyone can reopen. */
	async update(threadId: string, actor: string, input: UpdateThread): Promise<ThreadView> {
		const thread = await this.open(threadId);
		if (thread.created_by !== actor && (input.name !== undefined || input.archived === true)) {
			const serverId = stringToRecordId.encode(thread.server_id as RecordId);
			const flag = Permissions.MANAGE_CHANNELS;
			if (!(await this.roles.hasPermission(actor, serverId, flag, threadId))) {
				throw new ForbiddenException('Only whoever started it, or a moderator, can do that');
			}
		}
		const now = new Date();
		const row = await this.channels.merge(thread.id, {
			...(input.name === undefined ? {} : { name: input.name }),
			...(input.archived === undefined
				? {}
				: { active_until: input.archived ? now : quietFrom(now) }),
			updated_at: now
		});
		await this.record(row, actor, 'thread_update', { archived: input.archived });
		await this.announce(row);
		return this.view(row, actor);
	}

	async get(threadId: string, actor: string): Promise<ThreadView> {
		return this.view(await this.open(threadId), actor);
	}

	async list(parentId: string, archived: boolean, page: { limit?: number; offset?: number }) {
		const parent = stringToRecordId.decode(parentId);
		const { items, total } = await this.channels.findThreadsPage(parent, archived, page);
		return { items: await this.summarise(items), total };
	}

	/** The threads someone follows on a server that haven't gone quiet. */
	async followed(serverId: string, actor: string): Promise<ThreadView[]> {
		const mine = await this.follows.findMany({ user_id: actor });
		const rows = (await this.channels.findByIds(mine.map((f) => f.thread_id))).filter(
			(t) =>
				t.server_id &&
				stringToRecordId.encode(t.server_id) === serverId &&
				!isArchived({ active_until: iso(t.active_until as Date) })
		);
		const ids = rows.map((t) => stringToRecordId.encode(t.id));
		const readable = await this.access.canReadChannels(actor, ids);
		const threads = await this.summarise(rows);
		return threads
			.filter((t) => readable.has(t.id))
			.map((t) =>
				this.seenBy(
					t,
					mine.find((f) => stringToRecordId.encode(f.thread_id) === t.id)
				)
			);
	}

	async follow(threadId: string, actor: string): Promise<ThreadView> {
		const thread = await this.open(threadId);
		await this.follows.follow(thread.id, actor, new Date());
		await this.tellFollowers(thread, [actor]);
		return this.view(thread, actor);
	}

	async unfollow(threadId: string, actor: string): Promise<ThreadView> {
		const thread = await this.open(threadId);
		await this.follows.deleteWhere({ thread_id: thread.id, user_id: actor });
		await this.tellFollowers(thread, [actor]);
		return this.view(thread, actor);
	}

	/** Reading is only kept for the threads someone follows. */
	async markRead(threadId: string, actor: string): Promise<void> {
		await this.follows.mergeWhere(
			{ thread_id: stringToRecordId.decode(threadId), user_id: actor },
			{ last_read_at: new Date() }
		);
	}

	/** A message keeps the thread open, and whoever takes part follows it. */
	async messageSent(thread: ChannelRow, sender: string, mentioned: string[]): Promise<void> {
		const now = new Date();
		const row = await this.channels.merge(thread.id, { active_until: quietFrom(now) });
		await this.follows.follow(thread.id, sender, now);
		for (const did of mentioned) await this.follows.follow(thread.id, did);
		await this.announce(row, sender);
		await this.tellFollowers(row, [sender, ...mentioned]);
	}

	/** People who may have just started following it, so it shows up for them. */
	private async tellFollowers(row: ChannelRow, dids: string[]): Promise<void> {
		for (const did of new Set(dids)) {
			const thread = await this.view(row, did);
			this.gateway.emitToUser(did, { op: WsOp.THREAD_UPDATE, d: { thread } });
		}
	}

	/** Message id → the thread started from it. */
	async startedFrom(messages: RecordId[]): Promise<Map<string, Thread>> {
		const threads = await this.summarise(await this.channels.findThreadsFrom(messages));
		return new Map(threads.map((t) => [t.root_message_id as string, t]));
	}

	/** Goes to whoever has the parent channel open to them. */
	async announce(row: ChannelRow, sender?: string): Promise<void> {
		const [thread] = await this.summarise([row]);
		this.gateway.emitToChannel(thread.parent_id, {
			op: WsOp.THREAD_UPDATE,
			d: { thread, sender_id: sender }
		});
	}

	private async open(threadId: string): Promise<ChannelRow> {
		const [thread] = await this.channels.findByIds([threadId]);
		if (thread?.type !== 'thread' || thread.deleted || thread.parent_deleted) {
			throw new NotFoundException('Thread not found');
		}
		return thread;
	}

	private async view(row: ChannelRow, actor: string): Promise<ThreadView> {
		const [thread] = await this.summarise([row]);
		const follow = await this.follows.findOne({ thread_id: row.id, user_id: actor });
		return this.seenBy(thread, follow);
	}

	private seenBy(thread: Thread, follow?: ThreadFollowRow | null): ThreadView {
		const last = thread.last_message_at;
		return {
			...thread,
			following: !!follow,
			unread: !!follow && !!last && new Date(last) > new Date(follow.last_read_at)
		};
	}

	private async summarise(rows: ChannelRow[]): Promise<Thread[]> {
		const counts = await this.messages.countByChannel(rows.map((r) => r.id));
		return rows.map((row) => {
			const id = stringToRecordId.encode(row.id);
			return {
				id,
				parent_id: stringToRecordId.encode(row.parent_id as RecordId),
				root_message_id: row.root_message_id
					? stringToRecordId.encode(row.root_message_id)
					: undefined,
				name: row.name ?? '',
				created_by: row.created_by ?? '',
				message_count: counts.get(id) ?? 0,
				last_message_at: row.last_message_at ? iso(row.last_message_at) : undefined,
				active_until: iso(row.active_until as Date)
			};
		});
	}

	/** Without the name: everyone on the server can be sent audit entries. */
	private record(
		row: ChannelRow,
		actorId: string,
		action: 'thread_create' | 'thread_update',
		metadata: Record<string, unknown> = {}
	) {
		const targetId = stringToRecordId.encode(row.id);
		return this.audit.record({
			serverId: stringToRecordId.encode(row.server_id as RecordId),
			actorId,
			action,
			targetKind: 'channel',
			targetId,
			channelId: stringToRecordId.encode(row.parent_id as RecordId),
			metadata
		});
	}
}
