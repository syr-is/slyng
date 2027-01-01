import { Injectable } from '@nestjs/common';
import type { BotDashboard, BotWebsite, CommandOption } from '@slyng/types';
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
	/** On the site's list. `name` and `description` are copies to search in, made when it goes there. */
	listed?: boolean;
	name?: string;
	/** Taken off by an admin of the site, so its owner can't put it back. */
	list_blocked?: boolean;
	/** What the install link asks for, as a permission bitmask. */
	install_permissions?: string;
	/** A website of its own that people can open. */
	dashboard?: BotDashboard | null;
	/** A website that people sign in to with Slyng, and the hashes of its secrets. */
	website?: BotWebsite | null;
	website_secrets?: WebsiteSecret[] | null;
	created_at: Date;
}
export interface WebsiteSecret {
	id: string;
	hash: string;
	created_at: Date;
}
export type BotWithDashboard = BotRow & { dashboard: BotDashboard };

@Injectable()
export class BotRepository extends BaseRepository<BotRow> {
	protected tableName = 'bot';
	constructor(db: DbService) {
		super(db);
	}

	/** One page of the public list, or of what admins took off it: most used first. */
	async findListed(
		blocked: boolean,
		page: { limit?: number; offset?: number; q?: string }
	): Promise<{ items: (BotRow & { server_count: number })[]; total: number }> {
		const filters = blocked ? { list_blocked: true } : { listed: true };
		const search = page.q ? { fields: ['name', 'description'], query: page.q } : undefined;
		const { where, bindings } = this.buildWhere(filters, search);
		const limit = Math.min(Math.max(1, page.limit ?? 25), 100);
		const [[items], total] = await Promise.all([
			this.db.query<[(BotRow & { server_count: number })[]]>(
				`SELECT *, count((SELECT VALUE id FROM server_member WHERE user_id = $parent.did))
					AS server_count FROM bot ${where}
					ORDER BY server_count DESC, name ASC, did ASC
					LIMIT ${limit} START ${Math.max(0, page.offset ?? 0)}`,
				bindings
			),
			this.count(filters, search)
		]);
		return { items: items ?? [], total };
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
	bot_permissions?: string | null;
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
