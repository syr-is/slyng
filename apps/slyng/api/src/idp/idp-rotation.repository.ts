import { Injectable } from '@nestjs/common';
import type { RecordId } from 'surrealdb';
import type { AegisBundle, RootRotation, RotationStatement } from '@slyng/types';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';

/**
 * Root-key rotation chain store (P12). One row per rotation statement; the
 * ordered set (seq 1..n) is a DID's rotation chain. Row fields mirror the
 * wire `RotationStatement` (v2), or `RootRotation` for an ID with a hash, so a
 * row round-trips to the public chain endpoint and back.
 *
 * Persistence invariant: the current root is ALWAYS resolved by verifying the
 * chain (RootKeyService), never read from a stored column. The identity's
 * `public_key` column stays pinned to the genesis (DID-deriving) key.
 */
export interface IdentityRotationRow extends Record<string, unknown> {
	id: RecordId;
	did: string;
	seq: number;
	/** Of an older ID. The newer kind names the rotation before in `previous`. */
	prev_root?: string;
	new_root: string;
	previous?: string;
	pq_root?: string;
	rotated_at: string;
	signature: string;
	pq_signature?: string;
	created_at: Date;
}

/** The other way round is `rotationRowToStatement`. */
function rotationRow(r: RotationStatement | RootRotation): Omit<IdentityRotationRow, 'id'> {
	const { did, seq, signature } = r;
	const created_at = new Date();
	return 'newRoot' in r
		? {
				did,
				seq,
				prev_root: r.prevRoot,
				new_root: r.newRoot,
				rotated_at: r.rotatedAt,
				signature,
				created_at
			}
		: {
				did,
				seq,
				previous: r.previous,
				new_root: r.root,
				pq_root: r.pq_root,
				rotated_at: r.rotated_at,
				signature,
				pq_signature: r.pq_signature,
				created_at
			};
}

@Injectable()
export class IdentityRotationRepository extends BaseRepository<IdentityRotationRow> {
	protected tableName = 'identity_rotation';
	constructor(db: DbService) {
		super(db);
	}

	/** The ordered rotation chain (seq ASC) for a DID. */
	async findChainByDid(did: string): Promise<IdentityRotationRow[]> {
		const result = await this.db.query<[IdentityRotationRow[]]>(
			`SELECT * FROM identity_rotation WHERE did = $did ORDER BY seq ASC`,
			{ did }
		);
		return result[0] ?? [];
	}

	/** The whole chain of an account that moves here, in place of anything left from before. */
	async replaceChain(did: string, chain: (RotationStatement | RootRotation)[]): Promise<void> {
		await this.db.query(
			`BEGIN TRANSACTION;
			 DELETE identity_rotation WHERE did = $did;
			 FOR $row IN $rows { CREATE identity_rotation CONTENT $row };
			 COMMIT TRANSACTION;`,
			{ did, rows: chain.map(rotationRow) }
		);
	}

	/**
	 * Atomically append a rotation statement and — for custodial (Aegis)
	 * rotations — re-wrap the identity's encrypted seed columns in ONE
	 * transaction, so the chain head and the stored seed can never diverge.
	 *
	 * The `(did, seq)` UNIQUE index makes a concurrent or replayed same-seq
	 * append fail here; the whole transaction rolls back (rollback protection
	 * at the DB tier, on top of the chain-prefix check the caller performs).
	 *
	 * The immutable `public_key` (genesis / DID-deriving key) is intentionally
	 * left untouched.
	 */
	async appendRotation(params: {
		statement: RotationStatement | RootRotation;
		now: Date;
		/** When present (custodial rotation), re-wrap the identity's Aegis seed. */
		rewrapAegis?: AegisBundle;
		/** Goes with `rewrapAegis`: the old recovery copy holds the retired seed. */
		recovery?: AegisBundle;
	}): Promise<void> {
		const { statement, now, rewrapAegis, recovery } = params;
		const rewrapClause = rewrapAegis
			? `UPDATE identity SET
					aegis_salt = $salt, aegis_nonce = $nonce, aegis_ct = $ct, aegis_tag = $tag,
					aegis_kdf_mem = $mem, aegis_kdf_it = $it, aegis_kdf_par = $par,
					recovery = $recovery, recovery_created_at = $now
				 WHERE did = $did;`
			: '';
		await this.db.query(
			`BEGIN TRANSACTION;
			 CREATE identity_rotation CONTENT $row;
			 ${rewrapClause}
			 COMMIT TRANSACTION;`,
			{
				did: statement.did,
				row: rotationRow(statement),
				now,
				...(rewrapAegis
					? {
							recovery,
							salt: rewrapAegis.salt,
							nonce: rewrapAegis.nonce,
							ct: rewrapAegis.ct,
							tag: rewrapAegis.tag,
							mem: rewrapAegis.kdf.mem,
							it: rewrapAegis.kdf.it,
							par: rewrapAegis.kdf.par
						}
					: {})
			}
		);
	}
}
