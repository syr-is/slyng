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
	created_at: Date;
	updated_at: Date;
}

@Injectable()
export class DashboardVisitRepository extends BaseRepository<DashboardVisitRow> {
	protected tableName = 'dashboard_visit';
	constructor(db: DbService) {
		super(db);
	}
}
