import { Injectable } from '@nestjs/common';
import type { BotDashboard, CommandOption } from '@slyng/types';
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
	description?: string | null;
	/** Anyone may add it to a server they manage, through its install link. */
	is_public?: boolean;
	/** What the install link asks for, as a permission bitmask. */
	install_permissions?: string;
	/** A website of its own that people can open. */
	dashboard?: BotDashboard | null;
	created_at: Date;
}
export type BotWithDashboard = BotRow & { dashboard: BotDashboard };

@Injectable()
export class BotRepository extends BaseRepository<BotRow> {
	protected tableName = 'bot';
	constructor(db: DbService) {
		super(db);
	}

	async withDashboard(dids: string[]): Promise<BotWithDashboard[]> {
		const [rows] = await this.db.query<[BotWithDashboard[]]>(
			`SELECT * FROM bot WHERE did IN $dids AND type::is::object(dashboard)`,
			{ dids }
		);
		return rows ?? [];
	}

	/** The bots in a server that have a dashboard. */
	async membersWithDashboard(serverId: RecordId): Promise<string[]> {
		const [dids] = await this.db.query<[string[]]>(
			`SELECT VALUE did FROM bot WHERE type::is::object(dashboard)
			   AND did IN (SELECT VALUE user_id FROM server_member WHERE server_id = $serverId)`,
			{ serverId }
		);
		return dids ?? [];
	}
}

export interface BotTokenRow extends Record<string, unknown> {
	id: RecordId;
	bot_did: string;
	name: string;
	token_hash: string;
	last_used_at?: Date | null;
	created_at: Date;
}

@Injectable()
export class BotTokenRepository extends BaseRepository<BotTokenRow> {
	protected tableName = 'bot_token';
	constructor(db: DbService) {
		super(db);
	}
}

/** A slash command. Without `server_id` it's available wherever the bot is. */
export interface BotCommandRow extends Record<string, unknown> {
	id: RecordId;
	bot_did: string;
	server_id?: RecordId | null;
	name: string;
	description: string;
	options: CommandOption[];
	required_permissions?: string | null;
	direct_messages: boolean;
	created_at: Date;
}

@Injectable()
export class BotCommandRepository extends BaseRepository<BotCommandRow> {
	protected tableName = 'bot_command';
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
