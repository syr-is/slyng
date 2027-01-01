import { Injectable } from '@nestjs/common';
import type { RecordId } from 'surrealdb';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';

/** One instance-level identity audit entry (profile/asset/story/… mutation). */
export interface IdpAuditRow extends Record<string, unknown> {
	id: RecordId;
	actor_did: string;
	action: string;
	target_kind: string;
	target_id: string | null;
	metadata: Record<string, unknown>;
	/** The team of bot makers it happened in. */
	team_id?: string;
	created_at: Date;
}

@Injectable()
export class IdpAuditRepository extends BaseRepository<IdpAuditRow> {
	protected tableName = 'idp_audit_log';
	constructor(db: DbService) {
		super(db);
	}

	async listForActor(
		actorDid: string,
		options: { limit?: number; offset?: number } = {}
	): Promise<{ items: IdpAuditRow[]; total: number }> {
		return this.findPage(
			{ actor_did: actorDid },
			{ sort: { field: 'created_at', order: 'desc' }, limit: options.limit, offset: options.offset }
		);
	}

	/** What happened in a team, or with some bots, newest first. */
	async findEvents(
		where: { team_id?: string; targets?: string[]; actions?: string[] },
		options: { limit?: number; offset?: number } = {}
	): Promise<{ items: IdpAuditRow[]; total: number }> {
		const conditions = [
			where.team_id && 'team_id = $team_id',
			where.targets && 'target_id IN $targets',
			where.actions && 'action IN $actions'
		].filter(Boolean);
		const limit = Math.min(Math.max(1, options.limit ?? 25), 100);
		const [items, counted] = await this.db.query<[IdpAuditRow[], { total: number }[]]>(
			`SELECT * FROM idp_audit_log WHERE ${conditions.join(' AND ')}
				ORDER BY created_at DESC LIMIT ${limit} START ${Math.max(0, options.offset ?? 0)};
			 SELECT count() AS total FROM idp_audit_log WHERE ${conditions.join(' AND ')} GROUP ALL`,
			where
		);
		return { items: items ?? [], total: counted?.[0]?.total ?? 0 };
	}
}
