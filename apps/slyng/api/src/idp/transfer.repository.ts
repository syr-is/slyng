import { Injectable } from '@nestjs/common';
import type {
	AegisBundle,
	GenesisRecord,
	IdentityImportResult,
	IdentityImportVerification,
	RootRotation,
	RotationStatement,
	TransferStatus
} from '@slyng/types';
import { RecordId } from 'surrealdb';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';
import type { ExportFile } from './signed-archive';

/** What a worker found in a file that has no account here yet. */
export interface MovedAccount {
	did: string;
	verification: IdentityImportVerification;
	identity: {
		did: string;
		public_key: string;
		aegis?: Omit<AegisBundle, 'pub'>;
		/** The record behind an ID with a hash. */
		genesis?: GenesisRecord;
		rotation_chain?: RotationStatement[] | RootRotation[];
	};
	display_name?: string | null;
}

export interface TransferRow extends Record<string, unknown> {
	id: RecordId;
	kind: 'export' | 'import';
	status: TransferStatus;
	did?: string;
	/** Unique: the DID until the job ends, which keeps each person to one at a time. */
	active: string;
	key: string;
	size?: number;
	queued_at?: Date;
	attempts: number;
	progress?: number;
	eta_seconds?: number;
	error?: string;
	result?: IdentityImportResult;
	created_at: Date;
	updated_at: Date;
	expires_at?: Date;
	/** Of the token that carries on with a move. */
	token_hash?: string;
	bundle?: MovedAccount;
	file?: ExportFile;
	/** The locked key as it was when an export was asked for. */
	locked_key?: string;
	signed_manifest?: string;
	download_hash?: string;
	download_expires_at?: Date;
}

/** Can be megabytes, and only a download needs them. */
const LIGHT = 'SELECT * OMIT signed_manifest, bundle FROM transfer';

@Injectable()
export class TransferRepository extends BaseRepository<TransferRow> {
	protected tableName = 'transfer';
	constructor(db: DbService) {
		super(db);
	}

	async get(id: string): Promise<TransferRow | null> {
		return this.findById(new RecordId('transfer', id));
	}

	/** Null if this person has one going already. */
	async start(id: string, row: Partial<TransferRow>): Promise<TransferRow | null> {
		try {
			return await this.createWithId(new RecordId('transfer', id), row);
		} catch (err) {
			if ((err as Error).message.includes('idx_transfer_active')) return null;
			throw err;
		}
	}

	/** What someone has here, newest first. */
	async findByDid(did: string): Promise<TransferRow[]> {
		const [rows] = await this.db.query<[TransferRow[]]>(
			`${LIGHT} WHERE did = $did
			   AND (status IN ['queued', 'working'] OR expires_at > time::now())
			 ORDER BY created_at DESC`,
			{ did }
		);
		return rows;
	}

	async findDownload(hash: string): Promise<TransferRow | null> {
		const [rows] = await this.db.query<[TransferRow[]]>(
			`SELECT * FROM transfer
			 WHERE download_hash = $hash AND download_expires_at > time::now() AND status = 'ready'`,
			{ hash }
		);
		return rows[0] ?? null;
	}

	async findQueued(): Promise<TransferRow[]> {
		const [rows] = await this.db.query<[TransferRow[]]>(
			`${LIGHT} WHERE status = 'queued' ORDER BY queued_at`
		);
		return rows;
	}

	async countQueuedBefore(when: Date): Promise<number> {
		const [rows] = await this.db.query<[{ total: number }[]]>(
			`SELECT count() AS total FROM transfer
			 WHERE status = 'queued' AND queued_at < $when GROUP ALL`,
			{ when }
		);
		return rows[0]?.total ?? 0;
	}

	/** Change a row that still has the status it was read with. Null if it doesn't. */
	async change(row: TransferRow, changes: Partial<TransferRow>): Promise<TransferRow | null> {
		const [rows] = await this.db.query<[TransferRow[]]>(
			`UPDATE $id MERGE $changes WHERE status = $status RETURN AFTER`,
			{ id: row.id, status: row.status, changes: { ...changes, updated_at: new Date() } }
		);
		return rows[0] ?? null;
	}

	/**
	 * Forget jobs. All that stays is where the file was, until no upload link
	 * to it works any more: a worker then deletes both. One that is on the job
	 * finds its claim gone and stops.
	 */
	async discard(
		where: { did: string } & Partial<Pick<TransferRow, 'id' | 'status' | 'kind'>>,
		except?: RecordId
	): Promise<TransferRow[]> {
		const conditions = Object.keys(where).map((key) => `${key} = $${key}`);
		if (except) conditions.push('id != $except');
		const [rows] = await this.db.query<[TransferRow[]]>(
			`UPDATE transfer CONTENT {
				kind: kind, key: key, status: 'failed', active: <string> id, attempts: attempts,
				created_at: created_at, updated_at: time::now(), expires_at: time::now() + 2h
			 } WHERE ${conditions.join(' AND ')} RETURN BEFORE`,
			{ ...where, except }
		);
		return rows;
	}
}
