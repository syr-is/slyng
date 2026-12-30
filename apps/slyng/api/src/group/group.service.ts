import {
	BadRequestException,
	ForbiddenException,
	Injectable,
	NotFoundException
} from '@nestjs/common';
import type { RecordId } from 'surrealdb';
import {
	GROUP_LIMIT,
	stringToRecordId,
	WsOp,
	type CreateGroup,
	type UpdateGroup
} from '@slyng/types';
import {
	ChannelParticipantRepository,
	ChannelRepository,
	type ChannelParticipantRow,
	type ChannelRow
} from '../channel/channel.repository';
import { ChatGateway } from '../gateway/chat.gateway';
import { DmPolicyService, dmRefusal } from '../relation/dm-policy.service';

/**
 * Conversations between a few people, without a server. Anyone in one can add
 * a friend of theirs and change its name or picture; only its owner can take
 * someone else out.
 */
@Injectable()
export class GroupService {
	constructor(
		private readonly channels: ChannelRepository,
		private readonly participants: ChannelParticipantRepository,
		private readonly policy: DmPolicyService,
		private readonly gateway: ChatGateway
	) {}

	async create(owner: string, input: CreateGroup): Promise<ChannelRow> {
		const others = [...new Set(input.user_ids)].filter((did) => did !== owner);
		if (!others.length) throw new BadRequestException('Pick at least one person');
		const joined = [owner];
		for (const did of others) {
			await this.assertCanAdd(owner, did, joined);
			joined.push(did);
		}
		const now = new Date();
		const group = await this.channels.create({
			type: 'group',
			...(input.name ? { name: input.name } : {}),
			created_by: owner,
			created_at: now,
			updated_at: now
		});
		for (const did of joined) await this.join(group.id, did, did === owner ? 'owner' : 'member');
		this.announce(group.id, joined);
		return group;
	}

	async update(groupId: string, actor: string, input: UpdateGroup): Promise<ChannelRow> {
		const { group, people } = await this.open(groupId, actor);
		const updated = await this.channels.merge(group.id, { ...input, updated_at: new Date() });
		this.announce(
			group.id,
			people.map((p) => p.user_id)
		);
		return updated;
	}

	async add(groupId: string, actor: string, did: string): Promise<void> {
		const { group, people } = await this.open(groupId, actor);
		const dids = people.map((p) => p.user_id);
		if (dids.includes(did)) return;
		if (dids.length >= GROUP_LIMIT) {
			throw new BadRequestException(`A group can have up to ${GROUP_LIMIT} people`);
		}
		await this.assertCanAdd(actor, did, dids);
		await this.join(group.id, did, 'member');
		this.announce(group.id, [...dids, did]);
	}

	/** Take someone out, or leave when it's yourself. */
	async remove(groupId: string, actor: string, did: string): Promise<void> {
		const { group, people } = await this.open(groupId, actor);
		const leaving = people.find((p) => p.user_id === did);
		if (!leaving) throw new NotFoundException('They are not in this group');
		const isOwner = people.some((p) => p.user_id === actor && p.role === 'owner');
		if (did !== actor && !isOwner) {
			throw new ForbiddenException('Only the owner can remove people');
		}

		await this.participants.delete(leaving.id);
		const left = people.filter((p) => p !== leaving);
		if (!left.length) {
			await this.channels.merge(group.id, {
				deleted: true,
				deleted_at: new Date(),
				deleted_by: actor
			});
		} else if (leaving.role === 'owner') {
			const [next] = [...left].sort((a, b) => +new Date(a.joined_at) - +new Date(b.joined_at));
			await this.participants.merge(next.id, { role: 'owner', updated_at: new Date() });
		}

		await this.gateway.evictUserFromGroup(did, groupId);
		this.gateway.emitToUser(did, {
			op: WsOp.GROUP_UPDATE,
			d: { channel_id: groupId, removed: true }
		});
		this.announce(
			group.id,
			left.map((p) => p.user_id)
		);
	}

	/** For someone whose account is being deleted. */
	async leaveAll(did: string): Promise<void> {
		const mine = await this.participants.findMany({ user_id: did });
		const channels = await this.channels.findByIds(mine.map((p) => p.channel_id));
		for (const { id, type, deleted } of channels) {
			if (type === 'group' && !deleted) await this.remove(stringToRecordId.encode(id), did, did);
		}
	}

	/** Friends only, who accept messages, and no one already here they blocked. */
	private async assertCanAdd(actor: string, did: string, present: string[]): Promise<void> {
		const check = await this.policy.canDM(actor, did);
		if (!check.allowed) throw new ForbiddenException(dmRefusal(check.reason));
		if (!(await this.policy.areFriends(actor, did))) {
			throw new ForbiddenException('You can only add friends to a group');
		}
		if (await this.policy.blockedWithAny(did, present)) {
			throw new ForbiddenException('This person cannot be added to this group');
		}
	}

	private async open(
		groupId: string,
		actor: string
	): Promise<{ group: ChannelRow; people: ChannelParticipantRow[] }> {
		const group = await this.channels.findById(groupId);
		if (group?.type === 'group' && !group.deleted) {
			const people = await this.participants.findMany({ channel_id: group.id });
			if (people.some((p) => p.user_id === actor)) return { group, people };
		}
		throw new NotFoundException('Group not found');
	}

	private async join(channel_id: RecordId, user_id: string, role: string): Promise<void> {
		const now = new Date();
		await this.participants.create({
			channel_id,
			user_id,
			role,
			joined_at: now,
			created_at: now,
			updated_at: now
		});
	}

	private announce(id: RecordId, dids: string[]): void {
		const event = { op: WsOp.GROUP_UPDATE, d: { channel_id: stringToRecordId.encode(id) } };
		for (const did of dids) this.gateway.emitToUser(did, event);
	}
}
