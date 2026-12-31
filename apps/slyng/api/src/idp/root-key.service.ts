import { Injectable } from '@nestjs/common';
import {
	currentRoot,
	encodeMultibase,
	isHashDid,
	sign,
	signRoot,
	ED25519_MULTICODEC_PREFIX,
	type CurrentRoot,
	type RootHistory
} from '@slyng/idp-crypto';
import type { RootRotation, RotationChainResponse, RotationStatement } from '@slyng/types';
import { IdentityRepository } from './idp.repository';
import { IdentityRotationRepository, type IdentityRotationRow } from './idp-rotation.repository';

/** What a root key makes: one signature for an older ID, two for one with a hash. */
export interface RootSigned {
	signature: string;
	pq_signature?: string;
}
export type RootSignFn = (statement: string) => Promise<RootSigned>;

/** Sign with the root of `did`, in the way its kind of ID needs. */
export async function signAs(did: string, statement: string, seed: Uint8Array): Promise<RootSigned> {
	return isHashDid(did)
		? signRoot(statement, seed)
		: { signature: encodeMultibase(await sign(statement, seed)) };
}

/** Multibase-encode a raw 32-byte Ed25519 root public key (prefix + key). */
export function rootKeyMultibase(publicKey: Uint8Array): string {
	return encodeMultibase(new Uint8Array([...ED25519_MULTICODEC_PREFIX, ...publicKey]));
}

/** A stored rotation as it was signed, which depends on the kind of ID. */
export function rotationRowToStatement(row: IdentityRotationRow): RotationStatement | RootRotation {
	const { did, seq, rotated_at, signature } = row;
	if (row.pq_root) {
		return {
			type: 'syr.rotation/0.2',
			did,
			seq,
			previous: row.previous as string,
			root: row.new_root,
			pq_root: row.pq_root,
			rotated_at,
			signature,
			pq_signature: row.pq_signature as string
		};
	}
	return {
		did,
		seq,
		prevRoot: row.prev_root as string,
		newRoot: row.new_root,
		rotatedAt: rotated_at,
		signature
	};
}

/**
 * The root keys of LOCAL identities. Whatever checks a root signature takes the
 * key from here, for either kind of ID: worked out from what the ID says and
 * the signed rotations since, never from a column that could drift from them.
 *
 * For identities of other homes there is `RemoteRootKeyService`.
 */
@Injectable()
export class RootKeyService {
	constructor(
		private readonly rotations: IdentityRotationRepository,
		private readonly identities: IdentityRepository
	) {}

	/** What this home publishes and sends along, for anyone to check. */
	async history(did: string): Promise<RootHistory> {
		const [rows, identity] = await Promise.all([
			this.rotations.findChainByDid(did),
			isHashDid(did) ? this.identities.findByDid(did) : null
		]);
		const rotations = rows.map(rotationRowToStatement) as RootHistory['rotations'];
		return identity?.genesis ? { genesis: identity.genesis, rotations } : { rotations };
	}

	/** Throws if what is stored doesn't add up. */
	async current(did: string): Promise<CurrentRoot> {
		return currentRoot(did, await this.history(did));
	}

	/** The public rotation-chain response: ordered chain + verified head. */
	async getChainResponse(did: string): Promise<RotationChainResponse> {
		const history = await this.history(did);
		const { root, pq_root, seq } = currentRoot(did, history);
		return {
			did,
			current_root: root,
			...(pq_root && { current_pq_root: pq_root }),
			rotation_seq: seq,
			chain: history.rotations
		};
	}
}
