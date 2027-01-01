import { Injectable } from '@nestjs/common';
import type { RecordId } from 'surrealdb';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';

/** What one person decided about one bot's dashboard. */
export interface DashboardVisitRow extends Record<string, unknown> {
	id: RecordId;
	user_id: string;
	bot_did: string;
	/** Where they opened it last. At another origin they are asked again. */
	origin: string;
	shares_profile: boolean;
	/** When they last refused to share it. */
	refused_at?: Date | null;
	/** Only together with the profile. Missing from before 1.4.2. */
	shares_friends?: boolean;
	friends_refused_at?: Date | null;
	created_at: Date;
	updated_at: Date;
}

@Injectable()
export class DashboardVisitRepository extends BaseRepository<DashboardVisitRow> {
	protected tableName = 'dashboard_visit';
	constructor(db: DbService) {
		super(db);
	}

	/** Those of `people` who tell this bot who they are, at the origin it has now. */
	async sharing(botDid: string, origin: string, people: string[]): Promise<string[]> {
		if (!people.length) return [];
		const [dids] = await this.db.query<[string[]]>(
			`SELECT VALUE user_id FROM dashboard_visit
			 WHERE bot_did = $botDid AND user_id IN $people
			   AND origin = $origin AND shares_profile = true`,
			{ botDid, origin, people }
		);
		return dids ?? [];
	}
}
