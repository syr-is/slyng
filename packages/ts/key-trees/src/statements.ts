/** What is signed. https://docs.slyng.gg/specs/key-trees and signed-actions explain the members. */

export type Signed<T> = T & { signature: string };

export type HolderKind = 'site' | 'device' | 'bot' | 'person';

export interface Grant {
	type: 'syr.grant/0.1';
	did: string;
	issuer: string;
	parent: string | null;
	key: string;
	holder: { kind: HolderKind; id: string };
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
	type: 'syr.revocation/0.1';
	did: string;
	grant: string;
	issuer: string;
	mode: 'ended' | 'compromised';
	revoked_at: string;
	since?: string;
}

/** IDs of what an action is about. */
export type ActionTarget = Partial<Record<'server' | 'channel' | 'message' | 'member', string>> &
	Record<string, string>;

export interface Action {
	type: 'syr.action/0.1';
	did: string;
	key: string;
	grant: string;
	site: string;
	action: string;
	target: ActionTarget;
	body_hash: string | null;
	issued_at: string;
	nonce: string;
}

export interface Receipt {
	type: 'syr.receipt/0.1';
	action: string;
	site: string;
	site_key: string;
	received_at: string;
}

/** How a bot may know someone. `root` isn't offered yet. */
export const IDENTITIES = ['private', 'server', 'site'] as const;
export type GrantIdentity = (typeof IDENTITIES)[number];

export interface GrantRequest {
	type: 'syr.grant-request/0.1';
	bot: string;
	key: string;
	site: string;
	person: string;
	identity: GrantIdentity;
	abilities: { id: string; why: string; required: boolean }[];
	servers?: string[];
	depth: number;
	suggested_days: number | null;
	return_to?: string;
	state?: string;
	issued_at: string;
	expires_at: string;
	nonce: string;
}

/**
 * The first level, which isn't a grant: how a root key approved a site's key
 * for someone when they signed in. Its ID is the hash of `text`.
 */
export interface Approval {
	text: string;
	signature: string;
	/** From the second root key, if the ID is one with a hash. */
	pq_signature?: string;
}
