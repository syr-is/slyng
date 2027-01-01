import { z } from 'zod';
import { ABILITY_IDS, IDENTITIES, type AbilityId, type GrantIdentity } from '@slyng/key-trees';
import { PublicKeySchema, SignedKeyProofSchema, StatementIdSchema } from '@slyng/key-trees/verify';
import { ConfirmField } from './bot-teams.js';
import type { MadeBy } from './integrations.js';

// Statements and abilities are in `@slyng/key-trees`, as bots need them too.
export {
	ABILITIES,
	ABILITY_IDS,
	abilityText,
	GRANT_ERRORS,
	IDENTITIES,
	isAbility,
	isInServers,
	isSensitive
} from '@slyng/key-trees';
export type {
	AbilityId,
	AbilityText,
	Action as SignedActionStatement,
	ActionTarget,
	Approval as SiteApproval,
	Grant,
	GrantErrorCode,
	GrantIdentity,
	GrantRequest,
	KeyProof,
	Receipt,
	Revocation,
	SignedCall
} from '@slyng/key-trees';
export {
	PublicKeySchema,
	SignedActionSchema,
	SignedCallSchema,
	SignedGrantRequestSchema,
	SignedGrantSchema,
	SignedReceiptSchema,
	SignedRevocationSchema,
	StatementIdSchema
} from '@slyng/key-trees/verify';

/** How long a permission can last, in days. `null` is until it is ended. */
export const GRANT_DAYS = [1, 30, 90, null] as const;
export type GrantDays = (typeof GRANT_DAYS)[number];
export const DEFAULT_GRANT_DAYS = 30;

export interface NamedServer {
	id: string;
	name: string;
}

/** Everything the permission screen shows. The site puts it together, never the bot. */
export interface PermissionAsk {
	/** A website asks when someone signs in with Slyng. */
	kind: 'bot' | 'website';
	bot_did: string;
	name: string;
	avatar_url: string | null;
	/** Who made it, and whether that is known for certain. */
	creator: { name: string; certain: boolean; team?: boolean } | null;
	/** Where the website is, in full. */
	origin: string | null;
	identity: GrantIdentity;
	abilities: { id: AbilityId; why: string; required: boolean }[];
	/** The servers to choose from: where the person and the bot both are. */
	servers: NamedServer[];
	/** It only asked for these servers, so the answer can't be all of them. */
	limited?: boolean;
	/** The name of the sandbox, if it is one. */
	sandbox?: string | null;
}

/** After an answer: where the bot's website waits, if it has one. Says nothing of the answer. */
export interface PermissionAnswered {
	return_to: string | null;
}

/** The key a bot signs with as itself, and never its private half. */
export interface BotKeyView extends MadeBy {
	key: string;
	/** What an action signed with it names as its grant. */
	grant_id: string;
	created_at: string;
	last_used_at: string | null;
}

const since = z.iso.datetime().optional();
/** Shows that whoever registers a key has its private half. */
export const RegisterBotKeySchema = z.object({
	proof: SignedKeyProofSchema,
	/** The one there is now ends. */
	replace: z.boolean().optional(),
	/** When somebody else got hold of the one before. From then on nothing it signed counts. */
	compromised_since: since,
	...ConfirmField
});
export type RegisterBotKey = z.infer<typeof RegisterBotKeySchema>;
export const EndBotKeySchema = z.object({ compromised_since: since });
export type EndBotKey = z.infer<typeof EndBotKeySchema>;

/** Someone in a direct message lets this bot read along. */
export interface ConversationBot {
	did: string;
	bot_did: string;
}

/** What the person chose. The grant is made from this, not from what was asked. */
export const PermissionAnswerSchema = z.object({
	identity: z.enum(IDENTITIES),
	abilities: z.array(z.enum(ABILITY_IDS)).max(50),
	/** `null` is every server where both are. With the `server` identity it is exactly one. */
	servers: z.array(z.string().min(1).max(200)).min(1).max(100).nullable(),
	days: z.union([z.literal(1), z.literal(30), z.literal(90), z.null()])
});
export type PermissionAnswer = z.infer<typeof PermissionAnswerSchema>;

/** One grant that is in use. */
export interface ConnectionGrant {
	id: string;
	/** `null` is every server where both are. */
	servers: NamedServer[] | null;
	abilities: AbilityId[];
	created_at: string;
	expires_at: string | null;
	last_used_at: string | null;
}

/** A row of `GET /connections`: a bot or a website that the person approved. */
export interface Connection {
	id: string;
	kind: 'bot' | 'website';
	bot_did: string;
	name: string;
	avatar_url: string | null;
	/** Where the website is. */
	origin: string | null;
	identity: GrantIdentity;
	/** The one it may know the person in, with the `server` identity. */
	server: NamedServer | null;
	/** What it may do. Empty if it may only know who somebody is. */
	grants: ConnectionGrant[];
	created_at: string;
	expires_at: string | null;
	last_used_at: string | null;
}

/** What `WsOp.GRANT_UPDATE` carries, and only to the bot it is about. */
export const GrantUpdateSchema = z.discriminatedUnion('state', [
	/** The answer to a request. `request` is the ID of that request. */
	z.object({
		state: z.literal('granted'),
		request: StatementIdSchema,
		/** The grant, signed. `null` if the bot only asked who somebody is. */
		grant: z.string().nullable(),
		/** What the site says about the person, signed, if there is no grant. */
		statement: z.string().nullable()
	}),
	z.object({
		state: z.literal('refused'),
		request: StatementIdSchema,
		code: z.literal('request_refused')
	}),
	z.object({
		state: z.literal('ending'),
		grant_id: StatementIdSchema,
		expires_at: z.iso.datetime()
	}),
	z.object({
		state: z.literal('ended'),
		grant_id: StatementIdSchema,
		code: z.enum(['grant_revoked', 'grant_expired'])
	})
]);
export type GrantUpdate = z.infer<typeof GrantUpdateSchema>;

/** A device that signs what someone does in the app, a row of `GET /connections/devices`. */
export interface SigningDevice {
	grant_id: string;
	name: string;
	current: boolean;
	created_at: string;
	last_used_at: string | null;
}

/** A device asks for its grant, with a key it made itself. */
export const DeviceGrantSchema = z.object({
	key: PublicKeySchema,
	name: z.string().trim().min(1).max(60)
});
export type DeviceGrant = z.infer<typeof DeviceGrantSchema>;

/** One key in the branch behind a signature. */
export interface SignatureKey {
	/** Who has the private half. */
	holder: 'person' | 'site' | 'device' | 'bot';
	/** The bot, if it is one. */
	bot_did: string | null;
	/** What the device is called. Only its owner is told. */
	name: string | null;
	key: string;
	/** `null` for a root key. */
	grant_id: string | null;
	/** The site that is asked about this key. */
	host: string;
	/** Seen from the moment of the signature: ended or ran out `_before` it, or only since. */
	state: 'good' | 'ended_before' | 'ended_since' | 'ran_out_since' | 'invalid' | 'not_checked';
	/** When it ended or ran out. */
	until: string | null;
	created_at: string | null;
	/** Whoever asks may end it. */
	can_end: boolean;
}

/** Who signed something, and whether that holds up. */
export interface SignatureInfo {
	action_id: string;
	/** Who it was done for. */
	did: string;
	/** The bot that did it, for them or as itself. */
	bot_did: string | null;
	signed_by: 'device' | 'bot' | 'site';
	/** Where it happened. */
	site: string;
	result: 'verified' | 'expired' | 'verified_up_to' | 'revoked' | 'invalid';
	/** What is wrong, for `invalid`. */
	reason: string | null;
	signed_at: string;
	received_at: string;
	/** From the root key down. */
	keys: SignatureKey[];
	/** Belongs to the content. With it, the content can be compared with its hash. */
	salt: string | null;
	/** All that is needed to check it elsewhere. Never for direct messages. */
	proof: Record<string, unknown> | null;
}

/** `GET …/signature`. `null` if it isn't signed, as everything from before 1.4. */
export interface SignatureReply {
	signature: SignatureInfo | null;
}
