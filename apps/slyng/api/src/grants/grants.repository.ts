import { Injectable } from '@nestjs/common';
import type {
	Action,
	Approval,
	Grant,
	GrantIdentity,
	Receipt,
	Revocation,
	Signed
} from '@slyng/key-trees';
import { RecordId } from 'surrealdb';
import { describeError } from '../common/describe-error';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';

export type EndReason =
	| 'removed'
	| 'replaced'
	| 'signed_out'
	| 'moved'
	| 'bot_removed'
	| 'bot_deleted'
	| 'account_deleted';

/** A key that may act for someone here. What counts is `statement`, the rest is for looking it up. */
export interface KeyGrantRow extends Record<string, unknown> {
	id: RecordId;
	grant_id: string;
	/** Who it acts for. The same as `bot_did` if it is a bot's own key. */
	did: string;
	key: string;
	holder_kind: 'bot' | 'device';
	bot_did?: string;
	/** Of a bot's own key: who registered it. */
	made_by?: string;
	/** What the person calls the device. Never shown to anyone else. */
	name?: string;
	/** A device's key only works in the session it was made in. */
	session_hash?: string;
	statement: Signed<Grant>;
	created_at: Date;
	expires_at?: Date;
	ended_at?: Date;
	end_reason?: EndReason;
	last_used_at?: Date;
	/** When its bot was told that it ends soon, and everyone that it ran out. */
	told_ending_at?: Date;
	told_expired_at?: Date;
}
/** Of a bot, for a person. */
export type BotGrantRow = KeyGrantRow & { bot_did: string };

@Injectable()
export class KeyGrantRepository extends BaseRepository<KeyGrantRow> {
	protected tableName = 'key_grant';
	constructor(db: DbService) {
		super(db);
	}

	/** Neither ended nor run out. */
	async findLive(filters: Partial<KeyGrantRow>): Promise<KeyGrantRow[]> {
		const { where, bindings } = this.buildWhere(filters);
		const [rows] = await this.db.query<[KeyGrantRow[]]>(
			`SELECT * FROM key_grant ${where} AND ended_at IS NONE
				AND (expires_at IS NONE OR expires_at > time::now()) ORDER BY created_at DESC`,
			bindings
		);
		return rows ?? [];
	}

	/** Of bots, with 3 days left. Those that were never longer than that go without a warning. */
	async findEnding(): Promise<BotGrantRow[]> {
		const [rows] = await this.db.query<[BotGrantRow[]]>(
			`SELECT * FROM key_grant WHERE holder_kind = 'bot' AND ended_at IS NONE
				AND told_ending_at IS NONE AND expires_at IS NOT NONE AND expires_at > time::now()
				AND expires_at < time::now() + 3d AND expires_at - created_at > 3d`
		);
		return rows ?? [];
	}

	/** Of bots, over by now, and nobody was told. */
	async findRunOut(): Promise<BotGrantRow[]> {
		const [rows] = await this.db.query<[BotGrantRow[]]>(
			`SELECT * FROM key_grant WHERE holder_kind = 'bot' AND ended_at IS NONE
				AND told_expired_at IS NONE AND expires_at IS NOT NONE AND expires_at <= time::now()`
		);
		return rows ?? [];
	}

	/** False if that was done already, by another copy of the server. */
	async tell(grant_id: string, what: 'ending' | 'expired'): Promise<boolean> {
		const field = what === 'ending' ? 'told_ending_at' : 'told_expired_at';
		const [rows] = await this.db.query<[unknown[]]>(
			`UPDATE key_grant SET ${field} = time::now()
				WHERE grant_id = $grant_id AND ${field} IS NONE RETURN AFTER`,
			{ grant_id }
		);
		return !!rows?.length;
	}

	/** Ends them, and says which ones this was news for. */
	async end(grantIds: string[], reason: EndReason, at: Date): Promise<KeyGrantRow[]> {
		const ended: KeyGrantRow[] = [];
		for (const grant_id of grantIds) {
			const [rows] = await this.db.query<[KeyGrantRow[]]>(
				`UPDATE key_grant SET ended_at = $at, end_reason = $reason
				 WHERE grant_id = $grant_id AND ended_at IS NONE RETURN AFTER`,
				{ grant_id, reason, at }
			);
			ended.push(...(rows ?? []));
		}
		return ended;
	}

	/** Lets an ended grant's key be used again. The statement still has it, for checking what it signed. */
	async freeKey(grant_id: string): Promise<void> {
		await this.db.query(
			`UPDATE key_grant SET key = string::concat(key, '#', grant_id)
				WHERE grant_id = $grant_id AND ended_at IS NOT NONE`,
			{ grant_id }
		);
	}

	/** The ones an ID took along when it moved, and nobody was told about yet. */
	async findMoved(did: string): Promise<KeyGrantRow[]> {
		const [rows] = await this.db.query<[KeyGrantRow[]]>(
			`SELECT * FROM key_grant WHERE (did = $did OR bot_did = $did) AND end_reason = 'moved'
				AND grant_id NOT IN (SELECT VALUE grant_id FROM key_revocation WHERE grant_id = $parent.grant_id)`,
			{ did }
		);
		return rows ?? [];
	}

	/** Noted once a minute at most, as it happens with every action. */
	async touch(grantId: string): Promise<void> {
		await this.db.query(
			`UPDATE key_grant SET last_used_at = time::now() WHERE grant_id = $grantId
				AND (last_used_at IS NONE OR last_used_at < time::now() - 1m) RETURN NONE`,
			{ grantId }
		);
	}
}

export interface KeyRevocationRow extends Record<string, unknown> {
	id: RecordId;
	grant_id: string;
	did: string;
	statement: Signed<Revocation>;
	created_at: Date;
}

@Injectable()
export class KeyRevocationRepository extends BaseRepository<KeyRevocationRow> {
	protected tableName = 'key_revocation';
	constructor(db: DbService) {
		super(db);
	}
}

@Injectable()
export class UsedNonceRepository extends BaseRepository {
	protected tableName = 'used_nonce';
	constructor(db: DbService) {
		super(db);
	}

	/** False if this key has used it before. The database lets only one of two at once have it. */
	async use(key: string, nonce: string, expires_at: Date): Promise<boolean> {
		try {
			await this.db.query('CREATE $id SET expires_at = $expires_at RETURN NONE', {
				id: new RecordId('used_nonce', [key, nonce]),
				expires_at
			});
			return true;
		} catch (err) {
			if (/already exists|conflict/i.test(describeError(err))) return false;
			throw err;
		}
	}

	async forgetOld(): Promise<void> {
		await this.db.query('DELETE used_nonce WHERE expires_at < time::now()');
	}
}

/** Something a key did, together with the receipt for it. */
export interface SignedActionRow extends Record<string, unknown> {
	id: RecordId;
	action_id: string;
	did: string;
	/** The bot that did it, for someone or as itself. */
	bot_did?: string;
	/** `site` if the person's device had no key, so the site signed for them. */
	holder_kind: 'bot' | 'device' | 'site';
	grant_id: string;
	/** The record it was about or that it made, such as a message. */
	subject?: string;
	statement: Signed<Action>;
	receipt: Signed<Receipt>;
	/** Belongs to the content: shown to who may read that, and deleted with it. */
	salt?: string;
	/** How the site's key was approved, if that is what signed. */
	approval?: Approval;
	created_at: Date;
}

@Injectable()
export class SignedActionRepository extends BaseRepository<SignedActionRow> {
	protected tableName = 'signed_action';
	constructor(db: DbService) {
		super(db);
	}

	/** Call this when content is deleted: then nobody can try texts on the hash anymore. */
	async forgetSalts(subject: string, except = ''): Promise<void> {
		await this.db.query(
			`UPDATE signed_action SET salt = NONE
			 WHERE subject = $subject AND action_id != $except RETURN NONE`,
			{ subject, except }
		);
	}

	/** The same for everything in a channel. Looks at every action, so only for deleting one. */
	async forgetChannel(channel: string): Promise<void> {
		await this.db.query(
			`UPDATE signed_action SET salt = NONE
			 WHERE statement.target.channel = $channel AND salt != NONE RETURN NONE`,
			{ channel }
		);
	}
}

/** A bot or a website that someone approved. What it may do is in its grants. */
export interface ConnectionRow extends Record<string, unknown> {
	id: RecordId;
	did: string;
	bot_did: string;
	kind: 'bot' | 'website';
	identity: GrantIdentity;
	/** With the `server` identity: the one where it may know the person. */
	server_id?: string | null;
	/** Where the website is. */
	origin?: string | null;
	/** It is gone once its last grant is. */
	needs_grant: boolean;
	expires_at?: Date | null;
	last_used_at?: Date;
	created_at: Date;
	updated_at: Date;
}

@Injectable()
export class ConnectionRepository extends BaseRepository<ConnectionRow> {
	protected tableName = 'connection';
	constructor(db: DbService) {
		super(db);
	}

	/** Deletes it. False if it was gone already. */
	async take(id: RecordId): Promise<boolean> {
		const [rows] = await this.db.query<[unknown[]]>('DELETE $id RETURN BEFORE', { id });
		return !!rows?.length;
	}

	async touch(id: RecordId): Promise<void> {
		await this.db.query(
			`UPDATE $id SET last_used_at = time::now()
			 WHERE last_used_at IS NONE OR last_used_at < time::now() - 1m RETURN NONE`,
			{ id }
		);
	}
}
