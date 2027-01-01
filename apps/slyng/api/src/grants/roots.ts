import {
	currentRoot,
	genesisRootMultibase,
	verifyByRoot,
	type RootHistory,
	type RootRotation,
	type RotationStatement
} from '@slyng/idp-crypto';
import type { Approval } from '@slyng/key-trees';
import type { Evidence, RootKey } from '@slyng/key-trees/verify';

/** What a verifier needs to know about someone's root keys, from what the site stored. */
export function rootsOf(did: string, history: RootHistory): Pick<Evidence, 'roots' | 'approvedBy'> {
	try {
		currentRoot(did, history);
	} catch {
		return { roots: null };
	}
	const first = history.genesis
		? { root: history.genesis.root, pq_root: history.genesis.pq_root }
		: { root: genesisRootMultibase(did), pq_root: null };
	const later = (history.rotations as (RootRotation | RotationStatement)[]).map((r) =>
		'newRoot' in r
			? { root: r.newRoot, pq_root: null, from: r.rotatedAt }
			: { root: r.root, pq_root: r.pq_root, from: r.rotated_at }
	);
	const roots: RootKey[] = [first, ...later].map(({ root }, i) => ({
		key: root,
		...(later[i] && { replaced_at: later[i].from })
	}));
	const approvedBy = (who: string, { text, ...signed }: Approval): string | null => {
		if (who !== did) return null;
		const by = [first, ...later].findIndex(({ root, pq_root }, seq) =>
			verifyByRoot(text, signed, { root, pq_root, seq })
		);
		return by < 0 ? null : roots[by].key;
	};
	return { roots, approvedBy };
}
