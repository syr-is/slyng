import {
	canonicalize,
	currentRoot,
	decodeMultibase,
	decodePublicKey,
	verify,
	verifyByRoot,
	type RootHistory
} from '@slyng/idp-crypto';

/**
 * What a home server sends to show that someone's own key let them sign in
 * here. Without it a server could name any DID and be believed.
 */
export interface IdentityProof extends RootHistory {
	/** The approval of `delegate_public_key`, as signed: canonical JSON. */
	statement: string;
	/** Made with the identity's current root key. */
	signature: string;
	/** From its second root key, which every ID with a hash has. */
	pq_signature?: string;
}

/** Every root key since the first, in order. Throws if the approval isn't the identity's own. */
export async function checkApproval(
	did: string,
	delegate: string,
	platformOrigin: string,
	proof: IdentityProof
): Promise<string[]> {
	const said = JSON.parse(proof.statement) as Record<string, unknown>;
	if (
		canonicalize(said) !== proof.statement ||
		said.did !== did ||
		said.delegate !== delegate ||
		said.platform_origin !== platformOrigin ||
		said.scope !== 'platform'
	) {
		throw new Error('the approval is for something else');
	}
	if (!verifyByRoot(proof.statement, proof, currentRoot(did, proof))) {
		throw new Error("the approval isn't signed by the identity");
	}
	return rootHistory(proof.rotations);
}

export const rootHistory = (rotations: RootHistory['rotations']) =>
	rotations.map((r) => ('newRoot' in r ? r.newRoot : r.root));

/**
 * Does `now` go on from what we knew? A replaced key can still sign a history
 * of its own, so the length says nothing.
 */
export const continues = (known: string[], now: string[]) =>
	known.length <= now.length && known.every((root, i) => root === now[i]);

/** The approval may be an old copy: only the server that holds the key can sign this. */
export const holdsDelegate = (delegate: string, challenge: string, signature: string) =>
	verify(challenge, decodeMultibase(signature), decodePublicKey(delegate));
