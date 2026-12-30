import { Injectable } from '@nestjs/common';
import type { RecordId } from 'surrealdb';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';

export interface SecondFactorRow extends Record<string, unknown> {
	id: RecordId;
	did: string;
	method: 'totp' | 'passkey' | 'backup';
	/** Waiting for the first code from the app; doesn't protect anything yet. */
	pending?: boolean;
	name?: string;
	/** totp: the secret, encrypted. backup: a keyed hash of the code. */
	secret?: string;
	/** totp: the last time step accepted, so a code works once. */
	last_step?: number;
	credential_id?: string;
	public_key?: string;
	counter?: number;
	transports?: string[];
	created_at: Date;
	last_used_at?: Date;
}

@Injectable()
export class SecondFactorRepository extends BaseRepository<SecondFactorRow> {
	protected tableName = 'second_factor';
	constructor(db: DbService) {
		super(db);
	}

	/** Everything in force: authenticator, passkeys and unused backup codes. */
	async findActive(did: string): Promise<SecondFactorRow[]> {
		const result = await this.db.query<[SecondFactorRow[]]>(
			`SELECT * FROM second_factor WHERE did = $did AND pending != true ORDER BY created_at ASC`,
			{ did }
		);
		return result[0] ?? [];
	}

	/** False if this step, or a later one, was already used. */
	async useStep(id: RecordId, step: number): Promise<boolean> {
		const result = await this.db.query<[SecondFactorRow[]]>(
			`UPDATE $id SET last_step = $step, last_used_at = $now, pending = false
			 WHERE last_step IS NONE OR last_step < $step RETURN AFTER`,
			{ id, step, now: new Date() }
		);
		return (result[0] ?? []).length === 1;
	}

	/** False if the code is unknown or was already used. */
	async useBackupCode(did: string, secret: string): Promise<boolean> {
		const result = await this.db.query<[SecondFactorRow[]]>(
			`DELETE second_factor WHERE did = $did AND method = 'backup' AND secret = $secret RETURN BEFORE`,
			{ did, secret }
		);
		return (result[0] ?? []).length === 1;
	}

	async replaceBackupCodes(did: string, secrets: string[]): Promise<void> {
		const now = new Date();
		await this.db.query(
			`BEGIN TRANSACTION;
			 DELETE second_factor WHERE did = $did AND method = 'backup';
			 INSERT INTO second_factor $rows;
			 COMMIT TRANSACTION;`,
			{
				did,
				rows: secrets.map((secret) => ({ did, method: 'backup', secret, created_at: now }))
			}
		);
	}
}
