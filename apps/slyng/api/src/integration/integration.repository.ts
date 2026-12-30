import { Injectable } from '@nestjs/common';
import type { RecordId } from 'surrealdb';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';

/**
 * What makes an account a bot. The rest of it is an ordinary local identity, so
 * profiles, roles, bans and mentions need to know nothing about bots.
 */
export interface BotRow extends Record<string, unknown> {
	id: RecordId;
	did: string;
	owner_id: string;
	token_hash: string;
	created_at: Date;
}

@Injectable()
export class BotRepository extends BaseRepository<BotRow> {
	protected tableName = 'bot';
	constructor(db: DbService) {
		super(db);
	}
}

export interface WebhookRow extends Record<string, unknown> {
	id: RecordId;
	server_id: RecordId;
	channel_id: RecordId;
	name: string;
	avatar_url: string | null;
	token_hash: string;
	/** Kept after deletion: its old messages still need a name. */
	deleted: boolean;
	created_at: Date;
}

@Injectable()
export class WebhookRepository extends BaseRepository<WebhookRow> {
	protected tableName = 'webhook';
	constructor(db: DbService) {
		super(db);
	}
}
