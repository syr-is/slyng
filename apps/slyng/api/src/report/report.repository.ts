import { Injectable } from '@nestjs/common';
import type { RecordId } from 'surrealdb';
import type { ReportReason, ReportStatus } from '@slyng/types';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';

export interface ReportRow extends Record<string, unknown> {
	id: RecordId;
	server_id: RecordId;
	reporter_id: string;
	target_user_id: string;
	message_id?: RecordId | null;
	channel_id?: RecordId | null;
	content?: string | null;
	reason: ReportReason;
	details?: string | null;
	status: ReportStatus;
	closed_by?: string | null;
	closed_at?: Date | null;
	created_at: Date;
	updated_at: Date;
}

@Injectable()
export class ReportRepository extends BaseRepository<ReportRow> {
	protected tableName = 'report';
	constructor(db: DbService) {
		super(db);
	}
}
