import { HttpException, Injectable, Logger } from '@nestjs/common';
import {
	generateRootKeypair,
	createRootRotation,
	createRotationStatement,
	createAegisBundle,
	currentRoot,
	type RootHistory
} from '@slyng/idp-crypto';
import type {
	AegisBundle,
	RootRotation,
	RotationRequest,
	RotationResult,
	RotationStatement,
	SecondFactorProof
} from '@slyng/types';
import { rootHistory } from '../auth/identity-proof';
import { IdpAuditService } from './idp-audit.service';
import { IdpCryptoService } from './idp-crypto.service';
import { RegistryService } from './registry.service';
import { SecondFactorService } from './second-factor.service';
import { RootKeyService, signAs, type RootSigned, type RootSignFn } from './root-key.service';
import { IdentityRotationRepository } from './idp-rotation.repository';
import {
	DelegatedKeyRepository,
	IdentityRepository,
	type DelegatedKeyRow,
	type IdentityRow
} from './idp.repository';

/**
 * Root-key rotation (P12). Retire the current root key of the caller's own
 * `did:syr` in favour of a successor, without changing the DID. Two modes:
 *
 * - `aegis` — the server holds the Aegis-encrypted root seed. The password
 *   unlocks it, a fresh root is minted, the successor statement is signed with
 *   the OLD key, then in one atomic step the chain row is appended and the
 *   stored seed is re-wrapped under the NEW root. Active delegations are
 *   re-signed under the new root and the hosting record is re-published.
 *
 * - `external` — the caller's device (Syner) produced a fully-formed,
 *   already-signed successor statement. The server only validates it against
 *   the stored chain (strict extension: seq = n+1, prevRoot = current root,
 *   valid signature) and appends it. No server-held keys are involved.
 *
 * The current root is always resolved from the VERIFIED chain (RootKeyService);
 * the identity's `public_key` column stays pinned to the genesis key.
 */
@Injectable()
export class RotationService {
	private readonly logger = new Logger(RotationService.name);

	constructor(
		private readonly identities: IdentityRepository,
		private readonly delegatedKeys: DelegatedKeyRepository,
		private readonly rotations: IdentityRotationRepository,
		private readonly rootKey: RootKeyService,
		private readonly crypto: IdpCryptoService,
		private readonly registry: RegistryService,
		private readonly secondFactor: SecondFactorService,
		private readonly audit: IdpAuditService
	) {}

	async rotate(did: string, req: RotationRequest): Promise<RotationResult> {
		const identity = await this.identities.findByDid(did);
		if (!identity) throw new HttpException('Identity not found', 404);

		if (req.mode === 'aegis') {
			if (!req.password) throw new HttpException('password is required for aegis rotation', 400);
			return this.rotateAegis(did, identity, req.password, req.second_factor);
		}
		if (!req.statement) throw new HttpException('statement is required for external rotation', 400);
		return this.rotateExternal(did, identity, req.statement);
	}

	private hasAegisSeed(identity: IdentityRow): boolean {
		return !!(
			identity.aegis_salt &&
			identity.aegis_nonce &&
			identity.aegis_ct &&
			identity.aegis_tag
		);
	}

	// ── custodial (server-held seed) ──────────────────────────────────────

	private async rotateAegis(
		did: string,
		identity: IdentityRow,
		password: string,
		proof?: SecondFactorProof
	): Promise<RotationResult> {
		if (!this.hasAegisSeed(identity)) {
			throw new HttpException(
				'This identity has no server-held seed — rotate from your device (mode=external).',
				400
			);
		}

		// Current chain state (verified — throws if the stored chain is corrupt).
		const history = await this.rootKey.history(did);
		const current = currentRoot(did, history);
		const nextSeq = current.seq + 1;

		const bundle = this.crypto.aegisBundleFromIdentity(identity);

		// Validate the password up front (a wrong one fails the Aegis decrypt).
		try {
			await this.crypto.withSeed({ bundle, password, action: async () => undefined });
		} catch {
			throw new HttpException('Incorrect password', 401);
		}
		await this.secondFactor.require(did, proof);

		// Active (non-revoked, non-expired) delegations get re-signed under the
		// new root so they keep verifying against the current root directly.
		const activeDelegations = (
			await this.delegatedKeys.findPlatformDelegationsByDid(did)
		).filter(
			(d) => !d.revoked_at && !(d.expires_at && new Date() > new Date(d.expires_at))
		);

		const prepared = await this.crypto.withSeed({
			bundle,
			password,
			action: async (oldSeed) => {
				const newKeypair = await generateRootKeypair();
				try {
					const { genesis } = history;
					const rotations = history.rotations as RootRotation[];
					const statement = genesis
						? createRootRotation({ genesis, rotations }, newKeypair.privateKey, oldSeed)
						: await createRotationStatement(
								did,
								nextSeq,
								current.root,
								newKeypair.publicKey,
								oldSeed
							);
					const newBundle = await createAegisBundle(newKeypair.privateKey, password);
					const recovery = await this.crypto.createRecovery(newKeypair.privateKey);
					const delegationSigs: { id: DelegatedKeyRow['id']; signed: RootSigned }[] = [];
					for (const d of activeDelegations) {
						delegationSigs.push({
							id: d.id,
							signed: await signAs(did, d.canonical_delegation, newKeypair.privateKey)
						});
					}
					return { statement, newBundle, recovery, delegationSigs };
				} finally {
					newKeypair.privateKey.fill(0);
				}
			}
		});

		// Self-check: the produced statement must extend the stored chain cleanly
		// (guards against an Aegis seed that no longer matches the chain head).
		const newRoot = rootHistory([prepared.statement] as RootHistory['rotations'])[0];
		try {
			if (this.extended(did, history, prepared.statement).root !== newRoot) throw new Error('root');
		} catch (err) {
			this.logger.error(
				`Aegis rotation for ${did.slice(0, 16)}… produced an invalid chain: ${(err as Error).message}`
			);
			throw new HttpException('Rotation aborted: server seed does not match the current root', 500);
		}

		// Atomic: append the chain row + re-wrap the identity's Aegis seed.
		await this.rotations.appendRotation({
			statement: prepared.statement,
			now: new Date(),
			rewrapAegis: prepared.newBundle as AegisBundle,
			recovery: prepared.recovery.bundle
		});

		// Re-sign active delegations under the new root (idempotent; a retired-root
		// delegation created before the rotation stays valid regardless).
		for (const { id, signed } of prepared.delegationSigs) {
			await this.delegatedKeys.merge(id, { ...signed });
		}

		// A signer under the NEW root (decrypts the freshly re-wrapped Aegis seed
		// with the same password) so the hosting-record re-publish re-signs
		// autonomously — no future manual sync required.
		const newRootSign: RootSignFn = (statement) =>
			this.crypto.withSeed({
				bundle: prepared.newBundle as AegisBundle,
				password,
				action: (seed) => signAs(did, statement, seed)
			});

		await this.finishRotation(did, nextSeq, newRoot, 'aegis', newRootSign);
		return {
			...this.result(did, nextSeq, newRoot),
			recovery_code: prepared.recovery.code
		};
	}

	// ── self-custody (device-held root) ───────────────────────────────────

	private async rotateExternal(
		did: string,
		identity: IdentityRow,
		statement: RotationStatement
	): Promise<RotationResult> {
		if (this.hasAegisSeed(identity)) {
			throw new HttpException(
				'This identity is password-custodied — rotate with mode=aegis so the server can re-wrap the seed.',
				400
			);
		}
		if (statement.did !== did) {
			throw new HttpException('Rotation statement is bound to a different DID', 400);
		}

		const history = await this.rootKey.history(did);
		const current = currentRoot(did, history);
		const nextSeq = current.seq + 1;

		// Strict extension of the stored chain — rollback protection pins the
		// whole prefix, not just max seq. These are rotation-chain errors (409),
		// deliberately NOT reused with optimistic-concurrency "stale" messaging.
		if (statement.seq !== nextSeq) {
			throw new HttpException(
				`Rotation chain error: seq must be ${nextSeq} (strict extension of the current chain)`,
				409
			);
		}
		if (statement.prevRoot !== current.root) {
			throw new HttpException(
				'Rotation chain error: prevRoot does not match the current verified root',
				409
			);
		}

		// Full verification with the candidate appended: signature under prevRoot,
		// seq continuity, DID binding, non-decreasing rotatedAt.
		try {
			this.extended(did, history, statement);
		} catch (err) {
			throw new HttpException(`Rotation chain error: ${(err as Error).message}`, 409);
		}

		await this.rotations.appendRotation({
			statement,
			now: new Date()
			// No Aegis re-wrap and no server-side delegation re-signing: the root
			// key lives on the device. Server delegations created before the
			// rotation stay valid under the retired root (verifier rule); the
			// device re-issues them via the two-round delegation flow if desired.
		});

		await this.finishRotation(did, statement.seq, statement.newRoot, 'external');
		return this.result(did, statement.seq, statement.newRoot);
	}

	// ── shared tail ───────────────────────────────────────────────────────

	private async finishRotation(
		did: string,
		seq: number,
		newRoot: string,
		mode: 'aegis' | 'external',
		rootSign?: RootSignFn
	): Promise<void> {
		// Re-publish hosting records under the new root (enqueues outbox work; for
		// custodial rotations `rootSign` re-signs them so the poller delivers).
		try {
			await this.registry.republishAfterRotation(did, rootSign);
		} catch (err) {
			this.logger.warn(
				`Rotation re-publish enqueue failed for ${did.slice(0, 16)}…: ${(err as Error).message}`
			);
		}
		void this.audit.record({
			actorDid: did,
			action: 'identity_rotate',
			targetKind: 'identity',
			targetId: did,
			metadata: { seq, mode, new_root: newRoot }
		});
		this.logger.log(`Rotated ${did.slice(0, 24)}… → seq ${seq} (${mode})`);
	}

	/** The root after one more rotation. Throws unless it follows from the ones before. */
	private extended(did: string, history: RootHistory, next: RotationStatement | RootRotation) {
		const rotations = [...history.rotations, next] as RootHistory['rotations'];
		return currentRoot(did, { ...history, rotations });
	}

	private result(did: string, seq: number, newRoot: string): RotationResult {
		return { did, rotation_seq: seq, current_root: newRoot, new_root: newRoot };
	}
}
