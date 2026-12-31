import { Injectable, Logger } from '@nestjs/common';
import { currentRoot, isHashDid, type RootHistory } from '@slyng/idp-crypto';
import type { GenesisRecord, RemoteRootResponse, RotationStatement } from '@slyng/types';

const FETCH_TIMEOUT_MS = 6000;

/** Minimal shape of a remote identity manifest's endpoints we care about. */
interface RemoteIdentityManifest {
	endpoints?: { rotations?: string; genesis?: string };
}

/**
 * A published, non-empty remote rotation chain that FAILED cryptographic
 * verification (seq gap, fork, bad signature, non-genesis start, cross-DID
 * replay, decreasing rotatedAt, …). The resolver MUST fail closed on this — it
 * must NEVER downgrade to the genesis key. An identity typically rotates
 * BECAUSE its genesis key was compromised; silently trusting genesis after a
 * broken chain would "verify" content against the very key the identity retired.
 */
export class RemoteChainVerificationError extends Error {
	constructor(
		readonly did: string,
		cause: unknown
	) {
		super(
			`remote rotation chain for ${did.slice(0, 24)}… failed verification: ` +
				`${cause instanceof Error ? cause.message : String(cause)}`
		);
		this.name = 'RemoteChainVerificationError';
	}
}

/**
 * Consuming-side trust anchor (P12): resolve a REMOTE `did:syr`'s CURRENT root
 * key from its published rotation chain, crypto-verified locally.
 *
 * Whenever slyng — acting as a syr CLIENT — verifies remote signed content or a
 * remote root signature, the key to verify against is the chain-resolved head,
 * NOT the genesis key parsed from the DID. This service fetches the identity
 * manifest to find the `rotations` endpoint, fetches the chain, and re-verifies
 * it here (`currentRoot`) — it never trusts the remote's advertised
 * `current_root`. The browser calls the slyng backend for this (see the authed
 * `GET /api/identity/remote-root` route), so the viewer's IP never leaks to the
 * remote host and no untrusted head is ever believed client-side.
 *
 * Two outcomes, kept strictly apart:
 * - **Genesis fallback (soft):** a peer that advertises no `rotations` endpoint,
 *   serves an empty chain, or is unreachable resolves to the genesis
 *   (DID-derived) key — an un-rotated peer must still verify.
 *   An ID with a hash has no key in it to fall back to, so it fails instead.
 * - **Hard failure (fail closed):** a NON-EMPTY chain that fails crypto
 *   verification throws `RemoteChainVerificationError`. It is NEVER downgraded
 *   to genesis — that would trust a key the identity provably rotated away from.
 *
 * Egress: the `rotations` URL advertised by a remote manifest is followed ONLY
 * when it lives on the same origin as the instance we were asked about. A
 * malicious manifest could otherwise point `endpoints.rotations` at an internal
 * address (cloud metadata, a localhost admin port) and turn this authed,
 * on-demand route into an SSRF primitive. Off-origin endpoints are refused (and
 * treated as "no chain", i.e. genesis) before any fetch is issued.
 */
@Injectable()
export class RemoteRootKeyService {
	private readonly logger = new Logger(RemoteRootKeyService.name);

	/**
	 * The slyng-verified current root of a remote DID as a wire response. This is
	 * what the authed `remote-root` endpoint returns to the browser. THROWS
	 * `RemoteChainVerificationError` if what the home publishes doesn't add up,
	 * or if an ID with a hash comes without the record it is the hash of.
	 */
	async resolveCurrentRoot(did: string, instanceUrl: string): Promise<RemoteRootResponse> {
		const history = await this.fetchHistory(did, instanceUrl);
		try {
			const { root, pq_root, seq } = currentRoot(did, history);
			return {
				did,
				current_root: root,
				...(pq_root && { current_pq_root: pq_root }),
				rotation_seq: seq
			};
		} catch (err) {
			this.logger.warn(
				`remote rotation chain for ${did.slice(0, 16)}… @ ${instanceUrl} failed ` +
					`verification: ${(err as Error).message}; failing closed (NOT genesis)`
			);
			throw new RemoteChainVerificationError(did, err);
		}
	}

	/** An unreachable home counts as one that never replaced the key. */
	private async fetchHistory(did: string, instanceUrl: string): Promise<RootHistory> {
		const originBase = this.originOf(instanceUrl);
		if (!originBase) return { rotations: [] };
		try {
			const manifest = await this.fetchJson<RemoteIdentityManifest>(
				`${originBase}/.well-known/syr/${encodeURIComponent(did)}`
			);
			const { rotations, genesis } = manifest?.endpoints ?? {};
			const [chain, record] = await Promise.all([
				this.follow<{ chain?: RotationStatement[] }>(rotations, originBase),
				isHashDid(did) ? this.follow<GenesisRecord>(genesis, originBase) : null
			]);
			return { genesis: record, rotations: chain?.chain ?? [] };
		} catch (err) {
			this.logger.warn(
				`remote root chain fetch failed for ${did.slice(0, 16)}… @ ${instanceUrl}: ` +
					`${(err as Error).message}; treating as un-rotated`
			);
			return { rotations: [] };
		}
	}

	/**
	 * Egress guard (SSRF): an endpoint MUST live on the same origin as the
	 * instance we were asked about. A remote manifest could otherwise point it at
	 * an internal address and make our authed server-side fetch it.
	 */
	private async follow<T>(url: string | undefined, originBase: string): Promise<T | null> {
		if (!url) return null;
		if (!this.isSameOrigin(url, originBase)) {
			this.logger.warn(
				`endpoint is off-origin (${this.originOf(url) ?? 'unparseable'} ≠ ${originBase}); refusing to follow`
			);
			return null;
		}
		return (await this.fetchJson<{ data?: T }>(url))?.data ?? null;
	}

	private async fetchJson<T>(url: string): Promise<T | null> {
		const res = await fetch(url, {
			headers: { Accept: 'application/json' },
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
		});
		return res.ok ? ((await res.json()) as T) : null;
	}

	/** Scheme+host+port origin of an http(s) URL, or null if unparseable/non-http(s). */
	private originOf(url: string): string | null {
		try {
			const u = new URL(url);
			if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
			return u.origin;
		} catch {
			return null;
		}
	}

	/** True iff `url` parses to an http(s) URL whose origin equals `origin`. */
	private isSameOrigin(url: string, origin: string): boolean {
		const o = this.originOf(url);
		return o !== null && o === origin;
	}
}
