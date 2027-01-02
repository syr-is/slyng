import {
	Injectable,
	Logger,
	Optional,
	ForbiddenException,
	NotFoundException,
	BadRequestException
} from '@nestjs/common';
import {
	WsOp,
	type AllowDms,
	type AllowFriendRequests,
	type BlockedByUpdate,
	type CloseFriendUpdate,
	type FollowUpdate
} from '@slyng/types';

import { DmPolicyService, type CanDmResult } from './dm-policy.service';
import { DmRequestService } from './dm-request.service';
import {
	CloseFriendRepository,
	FriendshipRepository,
	UserBlockRepository,
	UserIgnoreRepository
} from './relation.repository';
import { UserRepository } from '../auth/user.repository';
import { FollowRepository } from '../idp/idp-interaction.repository';
import { ChatGateway } from '../gateway/chat.gateway';

export interface RelationsSnapshot {
	friends: string[];
	incoming: Array<{ from: string; created_at: unknown }>;
	outgoing: Array<{ to: string; created_at: unknown }>;
	blocked: string[];
	ignored: string[];
	allow_dms: AllowDms;
	allow_friend_requests: AllowFriendRequests;
	/** did → syr_instance_url for every DID mentioned above, so the client
	 *  can resolve federated profiles without a second roundtrip. */
	instances: Record<string, string>;
}

/** Apart from the snapshot, whose shape older apps check. */
export interface RelationLists {
	blocked_by: string[];
	close_friends: string[];
	instances: Record<string, string>;
}

@Injectable()
export class RelationService {
	private readonly logger = new Logger(RelationService.name);

	constructor(
		private readonly friendships: FriendshipRepository,
		private readonly blocks: UserBlockRepository,
		private readonly ignores: UserIgnoreRepository,
		private readonly users: UserRepository,
		private readonly policy: DmPolicyService,
		private readonly requests: DmRequestService,
		private readonly closeFriends: CloseFriendRepository,
		private readonly follows: FollowRepository,
		@Optional() private readonly gateway?: ChatGateway
	) {}

	// ── Pair helpers ──
	private orderPair(a: string, b: string): [string, string] {
		return a < b ? [a, b] : [b, a];
	}

	// ── Queries ──
	areFriends(a: string, b: string): Promise<boolean> {
		return this.policy.areFriends(a, b);
	}

	async findPendingBetween(a: string, b: string) {
		const [lo, hi] = this.orderPair(a, b);
		return this.friendships.findOne({ user_a_id: lo, user_b_id: hi, status: 'pending' });
	}

	isBlocked(viewer: string, other: string): Promise<boolean> {
		return this.policy.isBlocked(viewer, other);
	}

	isBlockedByEither(a: string, b: string): Promise<boolean> {
		return this.policy.isBlockedByEither(a, b);
	}

	async isIgnored(viewer: string, other: string): Promise<boolean> {
		const row = await this.ignores.findOne({ user_id: viewer, ignored_id: other });
		return !!row;
	}

	/** At least one shared server row — used for the 'mutual' friend-request policy. */
	async sharedServer(a: string, b: string): Promise<boolean> {
		return (await this.requests.serversInCommon(a, b)).length > 0;
	}

	canDM(from: string, to: string): Promise<CanDmResult> {
		return this.policy.canDM(from, to);
	}

	async relationsFor(userId: string): Promise<RelationsSnapshot> {
		// Friendship rows where the caller is a participant.
		const asA = await this.friendships.findMany({ user_a_id: userId });
		const asB = await this.friendships.findMany({ user_b_id: userId });
		const rows = [...asA, ...asB];

		const friends: string[] = [];
		const incoming: Array<{ from: string; created_at: unknown }> = [];
		const outgoing: Array<{ to: string; created_at: unknown }> = [];
		for (const r of rows) {
			const row = r as any;
			const other = row.user_a_id === userId ? row.user_b_id : row.user_a_id;
			if (row.status === 'accepted') {
				friends.push(other);
			} else if (row.status === 'pending') {
				if (row.requested_by === userId) {
					outgoing.push({ to: other, created_at: row.created_at });
				} else {
					incoming.push({ from: other, created_at: row.created_at });
				}
			}
		}

		const [blockedRows, ignoredRows, me] = await Promise.all([
			this.blocks.findMany({ blocker_id: userId }),
			this.ignores.findMany({ user_id: userId }),
			this.users.findOne({ did: userId }) as Promise<any>
		]);

		const blocked = blockedRows.map((b) => b.blocked_id as string);
		const ignored = ignoredRows.map((i) => i.ignored_id as string);
		const allDids = new Set<string>([
			...friends,
			...incoming.map((r) => r.from),
			...outgoing.map((r) => r.to),
			...blocked,
			...ignored
		]);
		const instances = await this.users.instancesOf([...allDids]);

		return {
			friends,
			incoming,
			outgoing,
			blocked,
			ignored,
			allow_dms: (me?.allow_dms as AllowDms | undefined) ?? 'open',
			allow_friend_requests:
				(me?.allow_friend_requests as AllowFriendRequests | undefined) ?? 'open',
			instances
		};
	}

	async listsFor(userId: string): Promise<RelationLists> {
		const [blockers, close_friends] = await Promise.all([
			this.blocks.findMany({ blocked_id: userId }),
			this.closeFriends.closeFriendsOf(userId)
		]);
		const blocked_by = blockers.map((b) => b.blocker_id);
		const instances = await this.users.instancesOf([...blocked_by, ...close_friends]);
		return { blocked_by, close_friends, instances };
	}

	private async instanceFor(did: string): Promise<string | null> {
		const user = (await this.users.findOne({ did })) as any;
		return (user?.syr_instance_url as string | undefined) ?? null;
	}

	// ── Friend-request lifecycle ──
	async sendFriendRequest(from: string, to: string, syrInstanceUrl?: string) {
		if (from === to) throw new BadRequestException('Cannot friend yourself');
		if (await this.isBlockedByEither(from, to)) {
			throw new ForbiddenException('Cannot send request');
		}
		if (await this.areFriends(from, to)) {
			throw new BadRequestException('Already friends');
		}
		if (await this.findPendingBetween(from, to)) {
			throw new BadRequestException('Request already pending');
		}
		let target = (await this.users.findOne({ did: to })) as any;
		if (!target && syrInstanceUrl) {
			const now = new Date();
			target = await this.users.create({
				did: to,
				syr_instance_url: syrInstanceUrl,
				created_at: now,
				updated_at: now
			} as any);
		}
		if (!target) throw new NotFoundException('User not found');
		const policy = (target.allow_friend_requests as AllowFriendRequests | undefined) ?? 'open';
		if (policy === 'closed') {
			throw new ForbiddenException('This user is not accepting friend requests');
		}
		if (policy === 'mutual' && !(await this.sharedServer(from, to))) {
			throw new ForbiddenException('This user only accepts requests from members of shared servers');
		}

		const [lo, hi] = this.orderPair(from, to);
		const now = new Date();
		const row = await this.friendships.create({
			user_a_id: lo,
			user_b_id: hi,
			status: 'pending',
			requested_by: from,
			created_at: now,
			updated_at: now
		} as any);

		const senderInstance = await this.instanceFor(from);
		const targetInstance = (target.syr_instance_url as string | undefined) ?? null;

		// Notify recipient with a dedicated opcode so their UI badges the request.
		this.gateway?.emitToUser(to, {
			op: WsOp.FRIEND_REQUEST_RECEIVE,
			d: { from, created_at: now, instance_url: senderInstance }
		});
		// Echo to sender (other tabs) so outgoing list updates. Carries
		// created_at + target instance so the receiving store can populate
		// the outgoing map without a snapshot refetch.
		this.gateway?.emitToUser(from, {
			op: WsOp.FRIEND_REQUEST_UPDATE,
			d: {
				pair: { a: lo, b: hi },
				status: 'pending',
				by: from,
				created_at: now,
				instance_url: targetInstance
			}
		});
		this.logger.log(`Friend request: ${from.slice(0, 18)} -> ${to.slice(0, 18)}`);
		return row;
	}

	async acceptFriendRequest(actor: string, requester: string) {
		const pending = await this.findPendingBetween(actor, requester);
		if (!pending || pending.requested_by === actor) {
			throw new NotFoundException('No pending request from this user');
		}
		const updated = await this.friendships.merge(pending.id, {
			status: 'accepted',
			updated_at: new Date()
		} as any);
		await this.requests.befriended(actor, requester);
		const [lo, hi] = this.orderPair(actor, requester);
		const payload = { pair: { a: lo, b: hi }, status: 'accepted', by: actor };
		this.gateway?.emitToUser(actor, { op: WsOp.FRIEND_REQUEST_UPDATE, d: payload });
		this.gateway?.emitToUser(requester, { op: WsOp.FRIEND_REQUEST_UPDATE, d: payload });
		return updated;
	}

	async declineFriendRequest(actor: string, requester: string) {
		const pending = await this.findPendingBetween(actor, requester);
		if (!pending || pending.requested_by === actor) {
			throw new NotFoundException('No pending request from this user');
		}
		await this.friendships.delete(pending.id);
		const [lo, hi] = this.orderPair(actor, requester);
		const payload = { pair: { a: lo, b: hi }, status: 'declined', by: actor };
		this.gateway?.emitToUser(actor, { op: WsOp.FRIEND_REQUEST_UPDATE, d: payload });
		this.gateway?.emitToUser(requester, { op: WsOp.FRIEND_REQUEST_UPDATE, d: payload });
	}

	async cancelFriendRequest(actor: string, recipient: string) {
		const pending = await this.findPendingBetween(actor, recipient);
		if (!pending || pending.requested_by !== actor) {
			throw new NotFoundException('No outgoing request to this user');
		}
		await this.friendships.delete(pending.id);
		const [lo, hi] = this.orderPair(actor, recipient);
		const payload = { pair: { a: lo, b: hi }, status: 'cancelled', by: actor };
		this.gateway?.emitToUser(actor, { op: WsOp.FRIEND_REQUEST_UPDATE, d: payload });
		this.gateway?.emitToUser(recipient, { op: WsOp.FRIEND_REQUEST_UPDATE, d: payload });
	}

	async removeFriend(actor: string, other: string) {
		if (actor === other) throw new BadRequestException('Cannot unfriend yourself');
		const [lo, hi] = this.orderPair(actor, other);
		const row = await this.friendships.findOne({ user_a_id: lo, user_b_id: hi });
		if (!row) {
			throw new NotFoundException('Not a friend or pending');
		}
		const r = row as any;
		await this.friendships.delete(r.id);
		await this.endCloseFriends(actor, other);
		const status = r.status === 'accepted' ? 'removed' : 'cancelled';
		const payload = { pair: { a: lo, b: hi }, status, by: actor };
		this.gateway?.emitToUser(actor, { op: WsOp.FRIEND_REQUEST_UPDATE, d: payload });
		this.gateway?.emitToUser(other, { op: WsOp.FRIEND_REQUEST_UPDATE, d: payload });
	}

	// ── Close friends ──

	/** Only whose list it is hears of it. */
	async addCloseFriend(actor: string, friend: string): Promise<void> {
		if (!(await this.areFriends(actor, friend))) {
			throw new ForbiddenException('Only friends can be close friends');
		}
		const pair = { user_id: actor, friend_id: friend };
		if (!(await this.closeFriends.findOne(pair))) {
			try {
				await this.closeFriends.create({ ...pair, created_at: new Date() });
			} catch (err) {
				// Another click was faster.
				if (!(await this.closeFriends.findOne(pair))) throw err;
			}
		}
		this.tellCloseFriend(actor, { target: friend, close: true });
	}

	async removeCloseFriend(actor: string, friend: string): Promise<void> {
		await this.closeFriends.deleteWhere({ user_id: actor, friend_id: friend });
		this.tellCloseFriend(actor, { target: friend, close: false });
	}

	private async endCloseFriends(a: string, b: string): Promise<void> {
		for (const did of await this.closeFriends.endBetween(a, b)) {
			this.tellCloseFriend(did, { target: did === a ? b : a, close: false });
		}
	}

	private tellCloseFriend(did: string, d: CloseFriendUpdate): void {
		this.gateway?.emitToUser(did, { op: WsOp.CLOSE_FRIEND_UPDATE, d });
	}

	private tellBlocked(did: string, d: BlockedByUpdate): void {
		this.gateway?.emitToUser(did, { op: WsOp.BLOCKED_BY_UPDATE, d });
	}

	// ── Block ──
	async block(actor: string, target: string) {
		if (actor === target) throw new BadRequestException('Cannot block yourself');
		const existing = await this.blocks.findOne({ blocker_id: actor, blocked_id: target });
		if (existing) return existing;

		// Strip friendship (in either direction + status) + ignore.
		const [lo, hi] = this.orderPair(actor, target);
		await this.friendships.deleteWhere({ user_a_id: lo, user_b_id: hi });
		await this.ignores.deleteWhere({ user_id: actor, ignored_id: target });

		const now = new Date();
		const row = await this.blocks.create({
			blocker_id: actor,
			blocked_id: target,
			created_at: now,
			updated_at: now
		} as any);

		await this.requests.blocked(actor, target);
		await this.endCloseFriends(actor, target);
		for (const did of await this.follows.endBetween(actor, target)) {
			const d: FollowUpdate = { target: did === actor ? target : actor, following: false };
			this.gateway?.emitToUser(did, { op: WsOp.FOLLOW_UPDATE, d });
		}

		const targetInstance = await this.instanceFor(target);
		this.tellBlocked(target, {
			by: actor,
			blocked: true,
			instance_url: await this.instanceFor(actor)
		});
		this.gateway?.emitToUser(actor, {
			op: WsOp.BLOCK_UPDATE,
			d: { target, blocked: true, instance_url: targetInstance }
		});
		// Synthesize the ignore clear + friendship clear for the actor's own other tabs.
		this.gateway?.emitToUser(actor, {
			op: WsOp.IGNORE_UPDATE,
			d: { target, ignored: false }
		});
		this.gateway?.emitToUser(actor, {
			op: WsOp.FRIEND_REQUEST_UPDATE,
			d: { pair: { a: lo, b: hi }, status: 'removed', by: actor }
		});
		this.gateway?.emitToUser(target, {
			op: WsOp.FRIEND_REQUEST_UPDATE,
			d: { pair: { a: lo, b: hi }, status: 'removed', by: actor }
		});
		this.logger.log(`Block: ${actor.slice(0, 18)} -> ${target.slice(0, 18)}`);
		return row;
	}

	async unblock(actor: string, target: string) {
		const existing = await this.blocks.findOne({ blocker_id: actor, blocked_id: target });
		if (!existing) throw new NotFoundException('Not blocked');
		await this.blocks.delete(existing.id);
		this.gateway?.emitToUser(actor, {
			op: WsOp.BLOCK_UPDATE,
			d: { target, blocked: false }
		});
		this.tellBlocked(target, { by: actor, blocked: false });
	}

	// ── Ignore ──
	async ignore(actor: string, target: string) {
		if (actor === target) throw new BadRequestException('Cannot ignore yourself');
		if (await this.isBlocked(actor, target)) {
			throw new BadRequestException('User is blocked; unblock before ignoring');
		}
		const existing = await this.ignores.findOne({ user_id: actor, ignored_id: target });
		if (existing) return existing;

		const now = new Date();
		const row = await this.ignores.create({
			user_id: actor,
			ignored_id: target,
			created_at: now,
			updated_at: now
		} as any);
		const targetInstance = await this.instanceFor(target);
		this.gateway?.emitToUser(actor, {
			op: WsOp.IGNORE_UPDATE,
			d: { target, ignored: true, instance_url: targetInstance }
		});
		return row;
	}

	async unignore(actor: string, target: string) {
		const existing = await this.ignores.findOne({ user_id: actor, ignored_id: target });
		if (!existing) throw new NotFoundException('Not ignored');
		await this.ignores.delete(existing.id);
		this.gateway?.emitToUser(actor, {
			op: WsOp.IGNORE_UPDATE,
			d: { target, ignored: false }
		});
	}

	// ── Paginated lists (for settings panels) ──
	async listBlocked(userId: string, options: { limit?: number; offset?: number; q?: string } = {}) {
		return this.blocks.findPage(
			{ blocker_id: userId },
			{
				sort: { field: 'created_at', order: 'desc' },
				limit: options.limit,
				offset: options.offset,
				search: options.q ? { fields: ['blocked_id'], query: options.q } : undefined
			}
		);
	}

	async listBlockedBy(userId: string, options: { limit?: number; offset?: number; q?: string } = {}) {
		return this.blocks.findPage(
			{ blocked_id: userId },
			{
				sort: { field: 'created_at', order: 'desc' },
				limit: options.limit,
				offset: options.offset,
				search: options.q ? { fields: ['blocker_id'], query: options.q } : undefined
			}
		);
	}

	async listIgnored(userId: string, options: { limit?: number; offset?: number; q?: string } = {}) {
		return this.ignores.findPage(
			{ user_id: userId },
			{
				sort: { field: 'created_at', order: 'desc' },
				limit: options.limit,
				offset: options.offset,
				search: options.q ? { fields: ['ignored_id'], query: options.q } : undefined
			}
		);
	}

	async listFriends(userId: string, options: { limit?: number; offset?: number; q?: string } = {}) {
		const snapshot = await this.relationsFor(userId);
		const filtered = options.q
			? snapshot.friends.filter((d) => d.toLowerCase().includes(options.q!.toLowerCase()))
			: snapshot.friends;
		const start = options.offset ?? 0;
		const end = start + (options.limit ?? 50);
		return { items: filtered.slice(start, end).map((did) => ({ user_id: did })), total: filtered.length };
	}
}
