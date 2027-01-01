import { Injectable } from '@nestjs/common';
import type { BotPart, BotRole } from '@slyng/types';
import type { RecordId } from 'surrealdb';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';

/** People who make bots together. What each may do is in `BOT_RULES` and `TEAM_RULES`. */
export interface BotTeamRow extends Record<string, unknown> {
	id: RecordId;
	name: string;
	show_members: boolean;
	created_by: string;
	created_at: Date;
}

@Injectable()
export class BotTeamRepository extends BaseRepository<BotTeamRow> {
	protected tableName = 'bot_team';
	constructor(db: DbService) {
		super(db);
	}

	/** False if it still has bots, or is getting one at this moment. */
	async remove(id: RecordId): Promise<boolean> {
		const results = await this.db.queryRaw(
			`BEGIN TRANSACTION;
			 UPDATE $id SET changed_at = time::now() RETURN NONE;
			 IF array::len((SELECT id FROM bot WHERE team_id = $id)) > 0 { THROW 'has bots' };
			 DELETE bot_team_member WHERE team_id = $id;
			 DELETE $id;
			 COMMIT TRANSACTION;`,
			{ id }
		);
		const errors = results.flatMap((r) => (r.status === 'ERR' ? [String(r.result)] : []));
		if (!errors.length) return true;
		if (errors.some((e) => e.includes('has bots') || /conflict/i.test(e))) return false;
		throw new Error(errors.find((e) => !e.includes('not executed')) ?? errors[0]);
	}
}

export interface BotTeamMemberRow extends Record<string, unknown> {
	id: RecordId;
	team_id: RecordId;
	user_id: string;
	role: BotRole;
	/** Only these of the team's bots, by record, as a bot's DID can change. Null is all. */
	bots: RecordId[] | null;
	state: 'invited' | 'member';
	invited_by: string;
	created_at: Date;
}

/** The change would have left a team without an owner. */
export class LastOwner extends Error {}

@Injectable()
export class BotTeamMemberRepository extends BaseRepository<BotTeamMemberRow> {
	protected tableName = 'bot_team_member';
	constructor(db: DbService) {
		super(db);
	}

	/** True for whoever gets there first. */
	async accept(id: RecordId, user_id: string): Promise<boolean> {
		const [rows] = await this.db.query<[unknown[]]>(
			`UPDATE bot_team_member SET state = 'member', created_at = time::now()
			 WHERE id = $id AND user_id = $user_id AND state = 'invited' RETURN AFTER`,
			{ id, user_id }
		);
		return !!rows?.length;
	}

	/**
	 * Changes or, with null, removes someone, unless no owner would be left. It also writes
	 * to the team, so that the database refuses one of two owners who leave at once.
	 */
	async changeKeepingOwner(
		member: BotTeamMemberRow,
		change: Partial<BotTeamMemberRow> | null
	): Promise<void> {
		const results = await this.db.queryRaw(
			`BEGIN TRANSACTION;
			 UPDATE $team SET changed_at = time::now() RETURN NONE;
			 ${change ? 'UPDATE $id MERGE $change RETURN NONE' : 'DELETE $id'};
			 IF array::len((SELECT id FROM bot_team_member
				WHERE team_id = $team AND role = 'owner' AND state = 'member')) = 0 {
				THROW 'last owner'
			 };
			 COMMIT TRANSACTION;`,
			{ team: member.team_id, id: member.id, change }
		);
		const errors = results.flatMap((r) => (r.status === 'ERR' ? [String(r.result)] : []));
		if (!errors.length) return;
		if (errors.some((e) => e.includes('last owner'))) throw new LastOwner();
		throw new Error(errors.find((e) => !e.includes('not executed')) ?? errors[0]);
	}
}

/** Somebody who may use a sandbox, next to those who make the bot. */
export interface BotTesterRow extends Record<string, unknown> {
	id: RecordId;
	/** The sandbox. */
	bot_did: string;
	user_id: string;
	state: 'invited' | 'accepted';
	invited_by: string;
	created_at: Date;
}

@Injectable()
export class BotTesterRepository extends BaseRepository<BotTesterRow> {
	protected tableName = 'bot_tester';
	constructor(db: DbService) {
		super(db);
	}

	async accept(id: RecordId, user_id: string): Promise<boolean> {
		const [rows] = await this.db.query<[unknown[]]>(
			`UPDATE bot_tester SET state = 'accepted'
			 WHERE id = $id AND user_id = $user_id AND state = 'invited' RETURN AFTER`,
			{ id, user_id }
		);
		return !!rows?.length;
	}
}

/** Someone wants the settings of a sandbox to go to Production. What would change is worked out anew. */
export interface BotProposalRow extends Record<string, unknown> {
	id: RecordId;
	production_did: string;
	sandbox_did: string;
	parts: BotPart[];
	/** Of what was shown to whoever proposed it. */
	fingerprint: string;
	note: string;
	state: 'open' | 'approved' | 'refused' | 'withdrawn';
	proposed_by: string;
	decided_by?: string | null;
	created_at: Date;
	decided_at?: Date | null;
}

@Injectable()
export class BotProposalRepository extends BaseRepository<BotProposalRow> {
	protected tableName = 'bot_proposal';
	constructor(db: DbService) {
		super(db);
	}

	/** False if somebody else has decided already. */
	async decide(
		id: RecordId,
		state: 'approved' | 'refused' | 'withdrawn',
		decided_by: string
	): Promise<boolean> {
		const [rows] = await this.db
			.query<[unknown[]]>(
				`UPDATE bot_proposal SET state = $state, decided_by = $decided_by, decided_at = time::now()
				 WHERE id = $id AND state = 'open' RETURN AFTER`,
				{ id, state, decided_by }
			)
			.catch((err: Error) => {
				// Two at the same moment: the database lets one of them have it.
				if (/conflict/i.test(err.message)) return [[]] as [unknown[]];
				throw err;
			});
		return !!rows?.length;
	}

	/** It couldn't be carried out, so it is as if nobody had said yes. */
	async reopen(id: RecordId): Promise<void> {
		await this.merge(id, { state: 'open', decided_by: null, decided_at: null });
	}
}

/** How much a bot was used on one day. Counts, and nothing of what or by whom. */
export interface BotDayRow extends Record<string, unknown> {
	id: RecordId;
	bot_did: string;
	/** Such as `2026-11-30`, in UTC. */
	day: string;
	commands: number;
	errors: number;
}

@Injectable()
export class BotDayRepository extends BaseRepository<BotDayRow> {
	protected tableName = 'bot_day';
	constructor(db: DbService) {
		super(db);
	}

	async add(bot_did: string, day: string, commands: number, errors: number): Promise<void> {
		await this.db.query(
			`INSERT INTO bot_day { bot_did: $bot_did, day: $day, commands: $commands, errors: $errors }
			 ON DUPLICATE KEY UPDATE commands += $commands, errors += $errors RETURN NONE`,
			{ bot_did, day, commands, errors }
		);
	}

	async forgetBefore(day: string): Promise<void> {
		await this.db.query(`DELETE bot_day WHERE day < $day`, { day });
	}
}
