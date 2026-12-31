import { Injectable } from '@nestjs/common';
import type { RecordId } from 'surrealdb';
import type { MovedStatement } from '@slyng/types';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';

/** Where an older ID went. An ID moves once, so there is never a chain. */
export interface IdentityAliasRow extends Record<string, unknown> {
	id: RecordId;
	/** The older ID, which nobody uses anymore. */
	did: string;
	to: string;
	/** Signed by the older ID's root key. A bot's key is gone, so bots have none. */
	statement: MovedStatement | null;
	created_at: Date;
}

@Injectable()
export class IdentityAliasRepository extends BaseRepository<IdentityAliasRow> {
	protected tableName = 'identity_alias';
	constructor(db: DbService) {
		super(db);
	}

	/** The ID to use now: the same one, unless it has moved. */
	async current(did: string): Promise<string> {
		return (await this.findOne({ did }))?.to ?? did;
	}

	/** The older ID of someone who has moved here. */
	async former(did: string): Promise<string | null> {
		return (await this.findOne({ to: did }))?.did ?? null;
	}
}
