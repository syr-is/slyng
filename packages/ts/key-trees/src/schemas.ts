/** The form of every statement. Strict, so that nothing unknown is ever signed along. */
import { z } from 'zod';
import { ABILITY_IDS } from './abilities.js';
import type { SignedCall } from './signing.js';
import {
	IDENTITIES,
	type Action,
	type Approval,
	type Grant,
	type GrantRequest,
	type KeyProof,
	type Receipt,
	type Revocation,
	type Signed
} from './statements.js';

const did = z
	.string()
	.max(200)
	.regex(/^did:syr:z[1-9A-HJ-NP-Za-km-z]+$/);
/** An Ed25519 public key. */
export const PublicKeySchema = z
	.string()
	.max(64)
	.regex(/^z6Mk[1-9A-HJ-NP-Za-km-z]+$/);
export const StatementIdSchema = z.string().regex(/^sha256-[A-Za-z0-9_-]{43}$/);
const signature = z
	.string()
	.max(100)
	.regex(/^z[1-9A-HJ-NP-Za-km-z]+$/);
/** With `http` for a site on a private network, or on this very computer. */
const origin = z
	.string()
	.max(300)
	.regex(/^https?:\/\/[a-z0-9.:[\]-]+$/);
const time = z.iso.datetime();
const nonce = z.string().min(16).max(64);
/** A record's ID. */
const id = z.string().min(1).max(200);

export const SignedGrantSchema = z.strictObject({
	type: z.literal('syr.grant/0.1'),
	did,
	issuer: PublicKeySchema,
	parent: StatementIdSchema.nullable(),
	key: PublicKeySchema,
	holder: z.strictObject({
		kind: z.enum(['site', 'device', 'bot', 'person']),
		id: z.string().max(256)
	}),
	host: origin,
	sites: z
		.array(z.union([origin, z.literal('*')]))
		.min(1)
		.max(20),
	servers: z.array(id).min(1).max(100).optional(),
	abilities: z.array(z.string().max(64)).min(1).max(100),
	depth: z.number().int().min(0).max(5),
	issued_at: time,
	expires_at: time.nullable(),
	nonce,
	signature
}) satisfies z.ZodType<Signed<Grant>>;

export const SignedRevocationSchema = z.strictObject({
	type: z.literal('syr.revocation/0.1'),
	did,
	grant: StatementIdSchema,
	issuer: PublicKeySchema,
	mode: z.enum(['ended', 'compromised']),
	revoked_at: time,
	since: time.optional(),
	signature
}) satisfies z.ZodType<Signed<Revocation>>;

export const SignedActionSchema = z.strictObject({
	type: z.literal('syr.action/0.1'),
	did,
	key: PublicKeySchema,
	grant: StatementIdSchema,
	site: origin,
	action: z.string().max(64),
	target: z.record(z.string().max(32), id),
	body_hash: StatementIdSchema.nullable(),
	issued_at: time,
	nonce,
	signature
}) satisfies z.ZodType<Signed<Action>>;

export const SignedReceiptSchema = z.strictObject({
	type: z.literal('syr.receipt/0.1'),
	action: StatementIdSchema,
	site: origin,
	site_key: PublicKeySchema,
	received_at: time,
	signature
}) satisfies z.ZodType<Signed<Receipt>>;

export const SignedCallSchema = z.strictObject({
	action: SignedActionSchema,
	salt: nonce.nullable()
}) satisfies z.ZodType<SignedCall>;

export const SignedGrantRequestSchema = z
	.strictObject({
		type: z.literal('syr.grant-request/0.1'),
		bot: did,
		key: PublicKeySchema,
		site: origin,
		person: z.union([z.string().regex(/^pid_[A-Za-z0-9_-]{43}$/), did]),
		identity: z.enum(IDENTITIES),
		abilities: z
			.array(
				z.strictObject({
					id: z.enum(ABILITY_IDS),
					why: z.string().trim().min(1).max(200),
					required: z.boolean()
				})
			)
			.max(50)
			.refine((list) => new Set(list.map((a) => a.id)).size === list.length, 'Each ability once'),
		servers: z.array(id).min(1).max(100).optional(),
		depth: z.number().int().min(0).max(2),
		suggested_days: z.number().int().min(1).max(90).nullable(),
		return_to: z
			.url({ protocol: /^https?$/ })
			.max(500)
			.optional(),
		state: z.string().max(512).optional(),
		issued_at: time,
		expires_at: time,
		nonce,
		signature
	})
	.refine((r) => !r.abilities.length || r.identity === 'site', {
		path: ['identity'],
		error: 'Abilities need the site identity'
	}) satisfies z.ZodType<Signed<GrantRequest>>;

export const SignedKeyProofSchema = z.strictObject({
	type: z.literal('syr.key-proof/0.1'),
	bot: did,
	site: origin,
	key: PublicKeySchema,
	challenge: nonce,
	signature
}) satisfies z.ZodType<Signed<KeyProof>>;

export const ApprovalSchema = z.object({
	text: z.string().max(4000),
	signature: z.string().max(200),
	pq_signature: z.string().max(10_000).optional()
}) satisfies z.ZodType<Approval>;
