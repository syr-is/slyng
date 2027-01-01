/**
 * Checks an action all the way up to the root key, in the order of
 * https://docs.slyng.gg/specs/key-status#checking-a-signature. What only the
 * site knows, such as the root keys, is handed in and has to come from the
 * site's own records, never from whoever shows the action.
 */
import { allCovered, isInServers } from './abilities.js';
import { hashOf } from './encoding.js';
import {
	SignedActionSchema,
	SignedGrantSchema,
	SignedReceiptSchema,
	SignedRevocationSchema,
	ApprovalSchema
} from './schemas.js';
import { idOf, isSignedBy } from './signing.js';
import type { Action, Approval, Grant, Receipt, Revocation, Signed } from './statements.js';

export * from './schemas.js';

export const MAX_GRANTS = 6;
export const MAX_SKEW_MS = 5 * 60_000;

export interface RootKey {
	key: string;
	/** From when the next one counts. Missing for the one in use. */
	replaced_at?: string;
}

export interface Evidence {
	action: Signed<Action>;
	/** The key's own grant first, the highest one last. Empty if the site's own key acts. */
	grants: Signed<Grant>[];
	/** Above those: how the root key approved the site's key. */
	approval?: Approval;
	/** All root keys of this identity, oldest first. Null if they can't be worked out. */
	roots: RootKey[] | null;
	/** Which root key signed the approval, if its signatures are good. */
	approvedBy?: (did: string, approval: Approval) => string | null;
	revocations: Signed<Revocation>[];
	/** Missing while the action is just arriving. */
	receipt?: Signed<Receipt>;
	/** Keys that sites sign with, by the origin of the site. */
	site_keys: Record<string, string[]>;
	/** Hosts that gave no answer about their keys. */
	unreachable: string[];
	now: string;
}

export type InvalidReason =
	| 'bad_format'
	| 'bad_chain'
	| 'bad_signature'
	| 'bad_receipt'
	| 'bad_rotation'
	| 'no_receipt'
	| 'wrong_time'
	| 'not_the_root'
	| 'root_replaced'
	| 'too_deep'
	| 'too_many_abilities'
	| 'too_many_sites'
	| 'too_many_servers'
	| 'issued_outside_parent'
	| 'outlives_parent'
	| 'wrong_host'
	| 'not_started'
	| 'ability_missing'
	| 'wrong_site'
	| 'wrong_server'
	| 'expired';

export type Result =
	| { result: 'verified' }
	| { result: 'verified_up_to'; host: string | null }
	| { result: 'expired' }
	| { result: 'revoked'; grant: string }
	| { result: 'invalid'; reason: InvalidReason };

const time = (text: string) => Date.parse(text);
const end = (grant: Grant) => (grant.expires_at === null ? Infinity : time(grant.expires_at));

/** Why `child` is more than `parent` may give, or nothing if it isn't. */
export function exceeds(child: Grant, parent: Grant): InvalidReason | undefined {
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

/** An approval counts as this grant. Null if it is something else. */
export function approvalAsGrant(approval: Approval): Grant | null {
	try {
		const said = JSON.parse(approval.text) as Record<string, unknown>;
		const { did, delegate, scope, platform_origin, createdAt } = said;
		if (scope !== 'platform' || 'type' in said) return null;
		const site = new URL(String(platform_origin)).origin;
		const grant = SignedGrantSchema.omit({ signature: true, nonce: true, issuer: true }).parse({
			type: 'syr.grant/0.1',
			did,
			parent: null,
			key: delegate,
			holder: { kind: 'site', id: site },
			host: site,
			sites: [site],
			abilities: ['*'],
			depth: 3,
			issued_at: createdAt,
			expires_at: null
		});
		return { ...grant, issuer: '', nonce: '' };
	} catch {
		return null;
	}
}

export const approvalId = (approval: Approval) => hashOf(approval.text);

/** Anything unexpected comes out as `invalid`, so this never throws. */
export function verify(evidence: Evidence): Result {
	const { action, grants, approval, roots, revocations, receipt, unreachable } = evidence;
	const invalid = (reason: InvalidReason): Result => ({ result: 'invalid', reason });

	// 1. Everything has the right form, and the action and its grant belong together.
	if (
		!SignedActionSchema.safeParse(action).success ||
		!grants.every((g) => SignedGrantSchema.safeParse(g).success) ||
		!revocations.every((r) => SignedRevocationSchema.safeParse(r).success) ||
		(receipt && !SignedReceiptSchema.safeParse(receipt).success) ||
		(approval && !ApprovalSchema.safeParse(approval).success) ||
		!Number.isFinite(time(evidence.now))
	) {
		return invalid('bad_format');
	}
	if (grants.some((g) => g.abilities.includes('credentials.issue'))) {
		return invalid('too_many_abilities');
	}
	const first = approval && approvalAsGrant(approval);
	if (approval && !first) return invalid('bad_format');
	const branch: { grant: Grant; id: string }[] = grants.map((g) => ({ grant: g, id: idOf(g) }));
	if (approval && first) branch.push({ grant: first, id: approvalId(approval) });
	if (!branch.length || branch.length > MAX_GRANTS) return invalid('bad_chain');
	const [{ grant: leaf, id: leafId }] = branch;
	if (action.did !== leaf.did || action.key !== leaf.key || action.grant !== leafId) {
		return invalid('bad_chain');
	}
	if (!isSignedBy(action, action.key)) return invalid('bad_signature');

	// 2. When it happened: what the site wrote down, or now if it just came in.
	let at = time(evidence.now);
	if (receipt) {
		const keys = evidence.site_keys[receipt.site] ?? [];
		if (
			receipt.site !== action.site ||
			receipt.action !== idOf(action) ||
			!keys.includes(receipt.site_key) ||
			!isSignedBy(receipt, receipt.site_key)
		) {
			return invalid('bad_receipt');
		}
		at = time(receipt.received_at);
	}
	if (!(Math.abs(at - time(action.issued_at)) <= MAX_SKEW_MS)) {
		return invalid(receipt ? 'wrong_time' : 'no_receipt');
	}

	// 3. Up the tree, each grant within the one above it.
	for (const [i, { grant }] of branch.entries()) {
		const parent = branch[i + 1];
		if (grant.did !== leaf.did) return invalid('bad_chain');
		if (parent) {
			if (grant.parent !== parent.id || grant.issuer !== parent.grant.key) {
				return invalid('bad_chain');
			}
			const problem = exceeds(grant, parent.grant);
			if (problem) return invalid(problem);
		}
		if (grant !== first && !isSignedBy(grants[i], grant.issuer)) return invalid('bad_signature');
	}

	// 4. The top one is signed by the root key of that time. A bot's own key is
	// the exception: its site signs for it, and only for itself.
	const top = branch[branch.length - 1].grant;
	if (top.parent !== null) return invalid('bad_chain');
	if (!roots?.length) return invalid('bad_rotation');
	const root = approval ? (evidence.approvedBy?.(top.did, approval) ?? null) : top.issuer;
	// An ID with a hash has two root keys, and a grant only has room for one signature.
	const enough = !!approval || top.did.startsWith('did:syr:z6Mk');
	const turn = enough ? roots.findIndex((r) => r.key === root) : -1;
	const bySite =
		!approval &&
		top.holder.kind === 'bot' &&
		top.holder.id === top.did &&
		top.host === action.site &&
		top.sites.every((s) => s === action.site) &&
		!!evidence.site_keys[action.site]?.includes(top.issuer);
	if (turn < 0 && !bySite) return invalid('not_the_root');
	const replaced = roots[turn]?.replaced_at;
	if (replaced && at >= time(replaced)) return invalid('root_replaced');

	// 5. The key may do this, there.
	if (!allCovered(leaf.abilities, [action.action])) return invalid('ability_missing');
	if (!leaf.sites.includes('*') && !leaf.sites.includes(action.site)) return invalid('wrong_site');
	const { server } = action.target;
	if (
		leaf.servers &&
		(server || isInServers(action.action)) &&
		!leaf.servers.includes(server ?? '')
	) {
		return invalid('wrong_server');
	}

	// 6. Nobody at or above a key had ended it by then.
	for (const [i, { grant, id }] of branch.entries()) {
		const above = [...branch.slice(i).map((b) => b.grant.issuer), roots[roots.length - 1].key];
		for (const revocation of revocations.filter((r) => r.grant === id)) {
			const own = revocation.issuer === grant.key;
			if (revocation.did !== grant.did || (!own && !above.includes(revocation.issuer))) continue;
			// A root key that was replaced has no say any more.
			const next = roots.find((r) => r.key === revocation.issuer)?.replaced_at;
			if (next && time(revocation.revoked_at) >= time(next)) continue;
			// A stolen key may end itself, but not rewrite what came before.
			if (own && revocation.mode === 'compromised') continue;
			if (!isSignedBy(revocation, revocation.issuer)) continue;
			const from =
				revocation.mode === 'compromised' ? (revocation.since ?? '') : revocation.revoked_at;
			// Whatever `since` says, nothing new is accepted. Without a date,
			// everything the key ever did is in doubt.
			if (!receipt || !(at < Math.min(time(from), time(revocation.revoked_at)))) {
				return { result: 'revoked', grant: id };
			}
		}
	}

	// 7. It had started, and hadn't run out by then.
	if (branch.some(({ grant }) => at < time(grant.issued_at) - MAX_SKEW_MS)) {
		return invalid('not_started');
	}
	if (branch.some(({ grant }) => at >= end(grant))) return invalid('expired');

	// 8. From the key up, say which host was the last to answer.
	const silent = branch.findIndex(({ grant }) => unreachable.includes(grant.host));
	if (silent >= 0) {
		return { result: 'verified_up_to', host: branch[silent - 1]?.grant.host ?? null };
	}
	if (turn < 0) return { result: 'verified_up_to', host: top.host };
	return branch.some(({ grant }) => time(evidence.now) >= end(grant))
		? { result: 'expired' }
		: { result: 'verified' };
}
