import { Injectable } from '@nestjs/common';
import type { RecordId } from 'surrealdb';
import { stringToRecordId, type DeviceRequestCreate, type Signed } from '@slyng/types';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';

/** One signed entry of an account's device log. */
export interface DeviceLogRow extends Record<string, unknown>, Signed {
	id: RecordId;
	did: string;
	/** Goes up with every new log. */
	generation: number;
	seq: number;
	/** The device it added, if any, and what its owner calls it. */
	device?: string;
	name?: string;
	/** Sealed for the added device by the one that approved it. */
	handover?: string;
	handover_by?: string;
	created_at: Date;
}

export interface DeviceRequestRow extends Record<string, unknown>, DeviceRequestCreate {
	id: RecordId;
	did: string;
	created_at: Date;
}

export interface ConversationEpochRow extends Record<string, unknown>, Signed {
	id: RecordId;
	channel_id: RecordId;
	epoch: number;
	created_at: Date;
}

/** An epoch's key, sealed for one device. */
export interface ConversationKeyRow extends Record<string, unknown> {
	id: RecordId;
	channel_id: RecordId;
	epoch: number;
	/** Whose device it is for. */
	did: string;
	device: string;
	/** The device that sealed it. */
	by: string;
	sealed: string;
}

@Injectable()
export class DeviceLogRepository extends BaseRepository<DeviceLogRow> {
	protected tableName = 'device_log';
	constructor(db: DbService) {
		super(db);
	}

	async findLogs(did: string): Promise<DeviceLogRow[]> {
		const [rows] = await this.db.query<[DeviceLogRow[]]>(
			`SELECT * FROM device_log WHERE did = $did ORDER BY generation ASC, seq ASC`,
			{ did }
		);
		return rows ?? [];
	}

	/** The entries that added these devices, whoever they belong to. */
	async findAdded(devices: string[]): Promise<DeviceLogRow[]> {
		const [rows] = await this.db.query<[DeviceLogRow[]]>(
			`SELECT * FROM device_log WHERE device IN $devices`,
			{ devices }
		);
		return rows ?? [];
	}

	/**
	 * Together with what goes with it: the added device's keys, or the end of
	 * the keys of devices that are out. All or nothing, so that no key is gone
	 * before its successor is here. Replaces rows from here on, which can
	 * only be ones that didn't belong to the log.
	 */
	async append(
		row: Omit<DeviceLogRow, 'id' | 'created_at'>,
		change: { keys?: Omit<ConversationKeyRow, 'id'>[]; dropKeysOf?: string | 'all' } = {}
	): Promise<void> {
		await this.db.query(
			`BEGIN TRANSACTION;
			 DELETE device_log WHERE did = $did AND generation = $generation AND seq >= $seq;
			 CREATE device_log CONTENT $row RETURN NONE;
			 DELETE conversation_key WHERE did = $did AND ($drop = 'all' OR device = $drop);
			 INSERT INTO conversation_key $keys RETURN NONE;
			 COMMIT TRANSACTION;`,
			{
				did: row.did,
				generation: row.generation,
				seq: row.seq,
				row: { ...row, created_at: new Date() },
				keys: change.keys ?? [],
				drop: change.dropKeysOf ?? ''
			}
		);
	}
}

@Injectable()
export class DeviceRequestRepository extends BaseRepository<DeviceRequestRow> {
	protected tableName = 'device_request';
	constructor(db: DbService) {
		super(db);
	}
}

@Injectable()
export class ConversationEpochRepository extends BaseRepository<ConversationEpochRow> {
	protected tableName = 'conversation_epoch';
	constructor(db: DbService) {
		super(db);
	}

	async findLatest(channel_id: RecordId): Promise<ConversationEpochRow | null> {
		const [row] = await this.findMany(
			{ channel_id },
			{ sort: { field: 'epoch', order: 'desc' }, limit: 1 }
		);
		return row ?? null;
	}

	async findIn(channels: string[]): Promise<ConversationEpochRow[]> {
		const [rows] = await this.db.query<[ConversationEpochRow[]]>(
			`SELECT * FROM conversation_epoch WHERE channel_id IN $channels`,
			{ channels: channels.map((c) => stringToRecordId.decode(c)) }
		);
		return rows ?? [];
	}

	/** With all its keys, and encryption on from then on. */
	async start(
		row: Omit<ConversationEpochRow, 'id' | 'created_at'>,
		keys: Omit<ConversationKeyRow, 'id'>[]
	): Promise<void> {
		await this.db.query(
			`BEGIN TRANSACTION;
			 CREATE conversation_epoch CONTENT $row RETURN NONE;
			 INSERT INTO conversation_key $keys RETURN NONE;
			 UPDATE $channel SET encrypted = true RETURN NONE;
			 COMMIT TRANSACTION;`,
			{ row: { ...row, created_at: new Date() }, keys, channel: row.channel_id }
		);
	}
}

@Injectable()
export class ConversationKeyRepository extends BaseRepository<ConversationKeyRow> {
	protected tableName = 'conversation_key';
	constructor(db: DbService) {
		super(db);
	}

	async inEncrypted(did: string): Promise<boolean> {
		const [rows] = await this.db.query<[unknown[]]>(
			`SELECT VALUE id FROM channel_participant
			 WHERE user_id = $did AND channel_id.encrypted = true LIMIT 1`,
			{ did }
		);
		return !!rows?.length;
	}

	/** Everyone with a direct conversation with this person, encrypted or not yet, themselves too. */
	async findPeople(did: string): Promise<string[]> {
		const [rows] = await this.db.query<[string[]]>(
			`SELECT VALUE user_id FROM channel_participant WHERE channel_id IN (
				SELECT VALUE channel_id FROM channel_participant
				WHERE user_id = $did AND channel_id.type = 'direct'
			 )`,
			{ did }
		);
		return [...new Set(rows ?? [])];
	}
}
