/**
 * The rules of the key tree specifications, as code. It is here to test the
 * specifications and make their test vectors, and isn't what Slyng runs.
 */
import { createHash } from 'node:crypto';
import {
	canonicalize,
	decodeMultibase,
	decodePublicKey,
	genesisRootMultibase,
	verify as verifySignature,
	verifyRotationChain,
	type RotationStatement
} from '../../../../packages/ts/idp-crypto/dist/index.mjs';
import { schemas } from './schemas';

export type Signed<T> = T & { signature: string };

export interface Grant {
	type: 'slyng.grant/0.1';
	did: string;
	issuer: string;
	parent: string | null;
	key: string;
	holder: { kind: 'site' | 'device' | 'bot' | 'person'; id: string };
	host: string;
	sites: string[];
	servers?: string[];
	abilities: string[];
	depth: number;
	issued_at: string;
	expires_at: string | null;
	nonce: string;
}

export interface Revocation {
	type: 'slyng.revocation/0.1';
	did: string;
	grant: string;
	issuer: string;
	mode: 'ended' | 'compromised';
	revoked_at: string;
	since?: string;
}

export interface Action {
	type: 'slyng.action/0.1';
	did: string;
	key: string;
	grant: string;
	site: string;
	action: string;
	target: Record<string, string>;
	body_hash: string | null;
	issued_at: string;
	nonce: string;
}

export interface Receipt {
	type: 'slyng.receipt/0.1';
	action: string;
	site: string;
	site_key: string;
	received_at: string;
}

export interface Evidence {
	action: Signed<Action>;
	/** The key's own grant first, the one signed by the root last. */
	grants: Signed<Grant>[];
	rotations: RotationStatement[];
	revocations: Signed<Revocation>[];
	receipt?: Signed<Receipt>;
	/** Keys that sites sign receipts with, from their own documents. */
	site_keys: Record<string, string[]>;
	/** Hosts that gave no answer about their keys. */
	unreachable: string[];
	/** When this is checked. */
	now: string;
}

export type Result =
	| { result: 'verified' }
	| { result: 'verified_up_to'; host: string | null }
	| { result: 'expired' }
	| { result: 'revoked'; grant: string }
	| { result: 'invalid'; reason: string };

export const MAX_GRANTS = 6;
export const MAX_SKEW_MS = 5 * 60_000;

const unsigned = <T extends object>(statement: T) => {
	const { signature: _, ...rest } = statement as T & { signature?: string };
	return rest;
};

/** Names a statement by what it says. The signature isn't part of it. */
export const idOf = (statement: object) =>
	`sha256-${createHash('sha256')
		.update(canonicalize(unsigned(statement)))
		.digest('base64url')}`;

const signedBy = (statement: { signature: string }, key: string) =>
	verifySignature(
		canonicalize(unsigned(statement)),
		decodeMultibase(statement.signature),
		decodePublicKey(key)
	).catch(() => false);

/** Too powerful to be given by accident, so no pattern covers them. */
const NAMED_ONLY = ['tree.publish', 'credentials.issue'];

/** `*` covers all, `messages.*` covers `messages.send`. */
export const covers = (wide: string, narrow: string) =>
	wide === narrow ||
	(!NAMED_ONLY.includes(narrow) &&
		(wide === '*' || (wide.endsWith('.*') && narrow.startsWith(wide.slice(0, -1)))));

const allCovered = (wide: string[], narrow: string[]) =>
	narrow.every((n) => wide.some((w) => covers(w, n)));

const time = (text: string) => Date.parse(text);
const end = (grant: Grant) => (grant.expires_at === null ? Infinity : time(grant.expires_at));

/** Why `child` is more than `parent` may give, or nothing if it isn't. */
export function exceeds(child: Grant, parent: Grant): string | undefined {
	if (parent.depth < 1 || child.depth > parent.depth - 1) return 'too_deep';
	if (!allCovered(parent.abilities, child.abilities)) return 'too_many_abilities';
	if (!parent.sites.includes('*') && !child.sites.every((s) => parent.sites.includes(s))) {
		return 'too_many_sites';
	}
	if (parent.servers && !child.servers?.every((s) => parent.servers!.includes(s))) {
		return 'too_many_servers';
	}
	if (time(child.issued_at) < time(parent.issued_at) || time(child.issued_at) >= end(parent)) {
		return 'issued_outside_parent';
	}
	if (end(child) > end(parent)) return 'outlives_parent';
	if (child.host !== (parent.holder.kind === 'site' ? parent.holder.id : parent.host)) {
		return 'wrong_host';
	}
}

export async function verify(evidence: Evidence): Promise<Result> {
	const { action, grants, rotations, revocations, receipt, unreachable } = evidence;
	const invalid = (reason: string): Result => ({ result: 'invalid', reason });

	// 1. Everything has the right form, and the action and its grant belong together.
	if (
		!schemas.Action.safeParse(action).success ||
		!grants.every((g) => schemas.Grant.safeParse(g).success) ||
		!revocations.every((r) => schemas.Revocation.safeParse(r).success) ||
		(receipt && !schemas.Receipt.safeParse(receipt).success)
	) {
		return invalid('bad_format');
	}
	if (grants.some((g) => g.abilities.includes('credentials.issue'))) {
		return invalid('too_many_abilities');
	}
	const [leaf] = grants;
	if (!leaf || grants.length > MAX_GRANTS) return invalid('bad_chain');
	if (action.did !== leaf.did || action.key !== leaf.key || action.grant !== idOf(leaf)) {
		return invalid('bad_chain');
	}
	if (!(await signedBy(action, action.key))) return invalid('bad_signature');

	// 2. When it happened: what the site wrote down, or now if it just came in.
	let at = time(evidence.now);
	if (receipt) {
		const keys = evidence.site_keys[receipt.site] ?? [];
		if (
			receipt.site !== action.site ||
			receipt.action !== idOf(action) ||
			!keys.includes(receipt.site_key) ||
			!(await signedBy(receipt, receipt.site_key))
		) {
			return invalid('bad_receipt');
		}
		at = time(receipt.received_at);
	}
	if (Math.abs(at - time(action.issued_at)) > MAX_SKEW_MS) {
		return invalid(receipt ? 'wrong_time' : 'no_receipt');
	}

	// 3. Up the tree, each grant within the one above it.
	for (const [i, grant] of grants.entries()) {
		const parent = grants[i + 1];
		if (grant.did !== leaf.did) return invalid('bad_chain');
		if (parent) {
			if (grant.parent !== idOf(parent) || grant.issuer !== parent.key) return invalid('bad_chain');
			const problem = exceeds(grant, parent);
			if (problem) return invalid(problem);
		}
		if (!(await signedBy(grant, grant.issuer))) return invalid('bad_signature');
	}

	// 4. The top one is signed by the root key of that time. A bot's own key is
	// the exception: its site signs for it, and only for itself.
	const top = grants.at(-1)!;
	if (top.parent !== null) return invalid('bad_chain');
	try {
		verifyRotationChain(top.did, rotations);
	} catch {
		return invalid('bad_rotation');
	}
	const roots = [genesisRootMultibase(top.did), ...rotations.map((r) => r.newRoot)];
	const turn = roots.indexOf(top.issuer);
	const bySite =
		top.holder.kind === 'bot' &&
		top.holder.id === top.did &&
		top.host === action.site &&
		top.sites.every((s) => s === action.site) &&
		!!evidence.site_keys[action.site]?.includes(top.issuer);
	if (turn < 0 && !bySite) return invalid('not_the_root');
	if (rotations[turn] && at >= time(rotations[turn].rotatedAt)) return invalid('root_replaced');

	// 5. The key may do this, there.
	if (!allCovered(leaf.abilities, [action.action])) return invalid('ability_missing');
	if (!leaf.sites.includes('*') && !leaf.sites.includes(action.site)) return invalid('wrong_site');
	if (leaf.servers && !leaf.servers.includes(action.target.server)) return invalid('wrong_server');

	// 6. Nobody at or above a key had ended it by then.
	for (const [i, grant] of grants.entries()) {
		const id = idOf(grant);
		const above = [...grants.slice(i).map((g) => g.issuer), roots.at(-1)];
		for (const revocation of revocations.filter((r) => r.grant === id)) {
			const own = revocation.issuer === grant.key;
			if (revocation.did !== grant.did || (!own && !above.includes(revocation.issuer))) continue;
			// A root key that was replaced has no say any more.
			const next = rotations[roots.indexOf(revocation.issuer)];
			if (next && time(revocation.revoked_at) >= time(next.rotatedAt)) continue;
			// A stolen key may end itself, but not rewrite what came before.
			if (own && revocation.mode === 'compromised') continue;
			if (!(await signedBy(revocation, revocation.issuer))) continue;
			const from =
				revocation.mode === 'compromised' ? (revocation.since ?? '') : revocation.revoked_at;
			// Whatever `since` says, nothing new is accepted. Without a date,
			// everything the key ever did is in doubt.
			if (!receipt || !(at < Math.min(time(from), time(revocation.revoked_at))))
				return { result: 'revoked', grant: id };
		}
	}

	// 7. It had started, and hadn't run out by then.
	if (grants.some((g) => at < time(g.issued_at) - MAX_SKEW_MS)) return invalid('not_started');
	if (grants.some((g) => at >= end(g))) return invalid('expired');

	// 8. From the key up, say which host was the last to answer.
	const silent = grants.findIndex((g) => unreachable.includes(g.host));
	if (silent >= 0) return { result: 'verified_up_to', host: grants[silent - 1]?.host ?? null };
	if (turn < 0) return { result: 'verified_up_to', host: top.host };
	return grants.some((g) => time(evidence.now) >= end(g))
		? { result: 'expired' }
		: { result: 'verified' };
}
