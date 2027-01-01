import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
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

/**
 * Asked with almost every request, so all of them are kept in memory. There is
 * one API process, and nobody else writes this table.
 */
@Injectable()
export class IdentityAliasRepository
	extends BaseRepository<IdentityAliasRow>
	implements OnApplicationBootstrap
{
	protected tableName = 'identity_alias';
	private readonly to = new Map<string, string>();
	private readonly from = new Map<string, string>();

	constructor(db: DbService) {
		super(db);
	}

	async onApplicationBootstrap(): Promise<void> {
		for (const { did, to } of await this.findMany()) this.remember(did, to);
	}

	/** Call this once it is stored. */
	remember(did: string, to: string): void {
		this.to.set(did, to);
		this.from.set(to, did);
	}

	/** The ID to use now: the same one, unless it has moved. */
	current(did: string): string {
		return this.to.get(did) ?? did;
	}

	/** The older ID of someone who has moved here. */
	former(did: string): string | null {
		return this.from.get(did) ?? null;
	}

	/** Call this once the account behind it is deleted: then the older ID is gone as well. */
	forget(did: string): void {
		const former = this.from.get(did);
		if (former) this.to.delete(former);
		this.from.delete(did);
	}
}
