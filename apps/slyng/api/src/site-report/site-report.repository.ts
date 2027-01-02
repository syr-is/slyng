import { Injectable } from '@nestjs/common';
import type { RecordId } from 'surrealdb';
import type { ReportReason, ReportStatus, SiteReportCreate } from '@slyng/types';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';

export interface SiteReportRow extends Record<string, unknown> {
	id: RecordId;
	kind: SiteReportCreate['kind'];
	reporter_id: string;
	/** The post's author, or the server's owner. */
	target_did: string;
	target_id: string;
	/** What it said when it was reported. */
	content: string | null;
	reason: ReportReason;
	details: string | null;
	status: ReportStatus;
	closed_by: string | null;
	closed_at: Date | null;
	created_at: Date;
}

@Injectable()
export class SiteReportRepository extends BaseRepository<SiteReportRow> {
	protected tableName = 'site_report';
	constructor(db: DbService) {
		super(db);
	}
}
