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
	/**
	 * Who it belongs to: one person, or a team. A sandbox has neither, as it belongs to
	 * whoever its Production belongs to. Ask `BotAccessService`, never this.
	 */
	owner_id?: string | null;
	team_id?: RecordId | null;
	created_by?: string;
	/** Only a sandbox has these. */
	production_did?: string;
	sandbox_name?: string;
	ends_at?: Date | null;
	/** It was cut off because of that. */
	ended?: boolean;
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
	/** Missing from those made before 1.4.1. */
	made_by?: string;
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

	/**
	 * Hands a bot over, if it still belongs to whom it did. It also writes to the team, so
	 * that the database refuses if that is being deleted.
	 */
	async assign(
		bot: BotRow,
		to: { owner_id: string; team_id: null } | { owner_id: null; team_id: RecordId }
	): Promise<boolean> {
		const results = await this.db.queryRaw(
			`BEGIN TRANSACTION;
			 IF $team != NULL {
				IF (SELECT VALUE id FROM ONLY $team) IS NONE { THROW 'no team' };
				UPDATE $team SET changed_at = time::now() RETURN NONE;
			 };
			 LET $changed = (UPDATE $id SET owner_id = $owner, team_id = $team
				WHERE (owner_id ?? NULL) = $was_owner AND (team_id ?? NULL) = $was_team RETURN AFTER);
			 IF array::len($changed) != 1 { THROW 'moved meanwhile' };
			 COMMIT TRANSACTION;`,
			{
				id: bot.id,
				owner: to.owner_id,
				team: to.team_id,
				was_owner: bot.owner_id ?? null,
				was_team: bot.team_id ?? null
			}
		);
		const errors = results.flatMap((r) => (r.status === 'ERR' ? [String(r.result)] : []));
		if (!errors.length) return true;
		if (errors.some((e) => /no team|moved meanwhile|conflict/i.test(e))) return false;
		throw new Error(errors.find((e) => !e.includes('not executed')) ?? errors[0]);
	}

	/** Secrets from before anyone wrote down who made them are its owner's. */
	async nameMakers(dids: string[], owner: string): Promise<void> {
		await this.db.query(
			`UPDATE bot_token SET made_by = $owner WHERE bot_did IN $dids AND made_by IS NONE RETURN NONE;
			 UPDATE key_grant SET made_by = $owner WHERE bot_did IN $dids AND did = bot_did
				AND made_by IS NONE RETURN NONE;
			 UPDATE bot SET website_secrets[WHERE made_by IS NONE].made_by = $owner
				WHERE did IN $dids AND type::is::array(website_secrets) RETURN NONE;`,
			{ dids, owner }
		);
	}

	/** Sandboxes whose end date has come, that are still to be switched off. */
	async findEnding(): Promise<BotRow[]> {
		const [rows] = await this.db.query<[BotRow[]]>(
			`SELECT * FROM bot WHERE production_did IS NOT NONE AND type::is::datetime(ends_at)
				AND ends_at <= time::now() AND ended != true`
		);
		return rows ?? [];
	}

	async findSandboxes(): Promise<BotRow[]> {
		const [rows] = await this.db.query<[BotRow[]]>(
			`SELECT * FROM bot WHERE production_did != NONE AND production_did != NULL`
		);
		return rows ?? [];
	}

	/** Sandboxes that are in a server. */
	async sandboxesIn(server_id: RecordId): Promise<BotRow[]> {
		const [rows] = await this.db.query<[BotRow[]]>(
			`SELECT * FROM bot WHERE production_did != NONE AND production_did != NULL
			   AND did IN (SELECT VALUE user_id FROM server_member WHERE server_id = $server_id)`,
			{ server_id }
		);
		return rows ?? [];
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
	/** Missing from those made before 1.4.1. */
	made_by?: string;
	/** Another one took its place, and this one works until then. */
	ends_at?: Date | null;
	last_used_at?: Date | null;
	created_at: Date;
}

@Injectable()
export class BotTokenRepository extends BaseRepository<BotTokenRow> {
	protected tableName = 'bot_token';
	constructor(db: DbService) {
		super(db);
	}

	/** False if it was replaced or revoked in the meantime. */
	async endAt(id: RecordId, ends_at: Date): Promise<boolean> {
		const [rows] = await this.db.query<[BotTokenRow[]]>(
			`UPDATE $id SET ends_at = $ends_at WHERE bot_did != NONE AND !ends_at`,
			{ id, ends_at }
		);
		return !!rows?.length;
	}

	/** Replaced ones whose time is over. */
	async findEnded(): Promise<BotTokenRow[]> {
		const [rows] = await this.db.query<[BotTokenRow[]]>(
			`SELECT * FROM bot_token WHERE type::is::datetime(ends_at) AND ends_at <= time::now()`
		);
		return rows ?? [];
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
