import { Injectable } from '@nestjs/common';
import type { AllowDms } from '@slyng/types';
import { UserRepository } from '../auth/user.repository';
import { BotAccessService, SANDBOX_ONLY } from '../bot-access/bot-access.service';
import { FriendshipRepository, UserBlockRepository } from './relation.repository';

type Refusal = 'blocked' | 'dm_closed' | 'dm_friends_only' | 'sandbox';
export type CanDmResult = { allowed: true } | { allowed: false; reason: Refusal };

/** Why a direct message was refused, for the person who tried. */
export function dmRefusal(reason: Refusal): string {
	return {
		blocked: 'You cannot message this user',
		dm_closed: 'This user is not accepting direct messages',
		dm_friends_only: 'This user is only accepting messages from friends',
		sandbox: SANDBOX_ONLY
	}[reason];
}

/**
 * Who may reach whom. Apart from `RelationService` because the gateway needs
 * these answers and `RelationService` needs the gateway.
 */
@Injectable()
export class DmPolicyService {
	constructor(
		private readonly friendships: FriendshipRepository,
		private readonly blocks: UserBlockRepository,
		private readonly users: UserRepository,
		private readonly botAccess: BotAccessService
	) {}

	async areFriends(a: string, b: string): Promise<boolean> {
		const [user_a_id, user_b_id] = a < b ? [a, b] : [b, a];
		return !!(await this.friendships.findOne({ user_a_id, user_b_id, status: 'accepted' }));
	}

	async friendsInCommon(a: string, b: string): Promise<string[]> {
		const [mine, theirs] = await Promise.all([a, b].map((did) => this.friendships.friendsOf(did)));
		return mine.filter((did) => theirs.includes(did));
	}

	async isBlocked(viewer: string, other: string): Promise<boolean> {
		return !!(await this.blocks.findOne({ blocker_id: viewer, blocked_id: other }));
	}

	async isBlockedByEither(a: string, b: string): Promise<boolean> {
		return this.blocks.anyBetween(a, [b]);
	}

	/** Whether this person and any of the others blocked one another. */
	blockedWithAny(did: string, others: string[]): Promise<boolean> {
		return this.blocks.anyBetween(did, others);
	}

	/** A sandbox talks with nobody but those who make or test it, whoever writes first. */
	async mayMeet(a: string, b: string): Promise<boolean> {
		return (await this.botAccess.canUse(a, b)) && (await this.botAccess.canUse(b, a));
	}

	/** Can `from` open or continue a direct message with `to`? */
	async canDM(from: string, to: string): Promise<CanDmResult> {
		if (from === to) return { allowed: true };
		if (await this.isBlockedByEither(from, to)) return { allowed: false, reason: 'blocked' };
		if (!(await this.mayMeet(from, to))) return { allowed: false, reason: 'sandbox' };
		const target = (await this.users.findOne({ did: to })) as { allow_dms?: AllowDms } | null;
		const policy = target?.allow_dms ?? 'open';
		if (policy === 'closed') return { allowed: false, reason: 'dm_closed' };
		if (policy === 'friends_only' && !(await this.areFriends(from, to))) {
			return { allowed: false, reason: 'dm_friends_only' };
		}
		return { allowed: true };
	}
}
