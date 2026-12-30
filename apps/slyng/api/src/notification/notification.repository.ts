import { Injectable } from '@nestjs/common';
import type { RecordId } from 'surrealdb';
import type { NotificationLevel } from '@slyng/types';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';

export interface NotificationLevelRow extends Record<string, unknown> {
	id: RecordId;
	did: string;
	/** `server:…` or `channel:…` */
	target: string;
	level: NotificationLevel;
}

export interface PushSubscriptionRow extends Record<string, unknown> {
	id: RecordId;
	did: string;
	/** The sign-in it was made from. When that ends, so do its notifications. */
	session: RecordId;
	endpoint: string;
	p256dh: string;
	auth: string;
	created_at: Date;
}

@Injectable()
export class NotificationLevelRepository extends BaseRepository<NotificationLevelRow> {
	protected tableName = 'notification_level';
	constructor(db: DbService) {
		super(db);
	}

	async set(did: string, target: string, level: NotificationLevel): Promise<void> {
		await this.db.query(
			`UPSERT notification_level SET did = $did, target = $target, level = $level
			 WHERE did = $did AND target = $target`,
			{ did, target, level }
		);
	}

	/** Every choice made about any of these targets, narrowed to some people. */
	async findForTargets(targets: string[], dids?: string[]): Promise<NotificationLevelRow[]> {
		const result = await this.db.query<[NotificationLevelRow[]]>(
			`SELECT * FROM notification_level WHERE target IN $targets ${dids ? 'AND did IN $dids' : ''}`,
			{ targets, ...(dids ? { dids } : {}) }
		);
		return result[0] ?? [];
	}
}

@Injectable()
export class PushSubscriptionRepository extends BaseRepository<PushSubscriptionRow> {
	protected tableName = 'push_subscription';
	constructor(db: DbService) {
		super(db);
	}

	/** A browser has one address: whoever signed in there last owns it. */
	async save(row: Omit<PushSubscriptionRow, 'id' | 'created_at'>): Promise<void> {
		// `$session` and `$auth` belong to SurrealDB, so the row goes in whole.
		await this.db.query(
			`BEGIN TRANSACTION;
			 DELETE push_subscription WHERE did = $did AND session.id = NONE;
			 DELETE push_subscription WHERE endpoint = $endpoint;
			 CREATE push_subscription CONTENT $row;
			 COMMIT TRANSACTION;`,
			{ did: row.did, endpoint: row.endpoint, row: { ...row, created_at: new Date() } }
		);
	}

	/** Only where that person is still signed in. */
	async findLive(dids: string[]): Promise<PushSubscriptionRow[]> {
		const result = await this.db.query<[PushSubscriptionRow[]]>(
			`SELECT * FROM push_subscription
			 WHERE did IN $dids AND session.did = did AND session.token_expires_at > $now`,
			{ dids, now: new Date().toISOString() }
		);
		return result[0] ?? [];
	}
}
