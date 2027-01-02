import { Injectable } from '@nestjs/common';
import type { RecordId } from 'surrealdb';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';
import type { Friendship, UserBlock, UserIgnore } from '@slyng/types';

@Injectable()
export class FriendshipRepository extends BaseRepository<Friendship> {
	protected tableName = 'friendship';
	constructor(db: DbService) { super(db); }

	async friendsOf(did: string): Promise<string[]> {
		const [rows] = await this.db.query<[Friendship[]]>(
			`SELECT * FROM friendship
			 WHERE (user_a_id = $did OR user_b_id = $did) AND status = 'accepted'`,
			{ did }
		);
		return (rows ?? []).map((f) => (f.user_a_id === did ? f.user_b_id : f.user_a_id));
	}
}

@Injectable()
export class UserBlockRepository extends BaseRepository<UserBlock> {
	protected tableName = 'user_block';
	constructor(db: DbService) { super(db); }

	/** Whether `did` and any of the others blocked one another. */
	async anyBetween(did: string, others: string[]): Promise<boolean> {
		if (!others.length) return false;
		const [rows] = await this.db.query<[unknown[]]>(
			`SELECT id FROM user_block
			 WHERE (blocker_id = $did AND blocked_id IN $others)
			    OR (blocked_id = $did AND blocker_id IN $others) LIMIT 1`,
			{ did, others }
		);
		return rows.length > 0;
	}

	/** Those of `others` who blocked `did`, or whom `did` blocked. */
	async blockedAmong(did: string, others: string[]): Promise<string[]> {
		if (!others.length) return [];
		const [blocked, blockers] = await this.db.query<[string[], string[]]>(
			`SELECT VALUE blocked_id FROM user_block WHERE blocker_id = $did AND blocked_id IN $others;
			 SELECT VALUE blocker_id FROM user_block WHERE blocked_id = $did AND blocker_id IN $others;`,
			{ did, others }
		);
		return [...(blocked ?? []), ...(blockers ?? [])];
	}

	/** Everyone who blocked `did` or whom `did` blocked: neither sees the other. */
	async eitherWay(did: string): Promise<string[]> {
		const [blocked, blockers] = await this.db.query<[string[], string[]]>(
			`SELECT VALUE blocked_id FROM user_block WHERE blocker_id = $did;
			 SELECT VALUE blocker_id FROM user_block WHERE blocked_id = $did;`,
			{ did }
		);
		return [...new Set([...(blocked ?? []), ...(blockers ?? [])])];
	}
}

export interface CloseFriendRow extends Record<string, unknown> {
	id: RecordId;
	user_id: string;
	friend_id: string;
	created_at: Date;
}

/** One-sided: whoever is on it isn't told. */
@Injectable()
export class CloseFriendRepository extends BaseRepository<CloseFriendRow> {
	protected tableName = 'close_friend';
	constructor(db: DbService) { super(db); }
}

@Injectable()
export class UserIgnoreRepository extends BaseRepository<UserIgnore> {
	protected tableName = 'user_ignore';
	constructor(db: DbService) { super(db); }
}
