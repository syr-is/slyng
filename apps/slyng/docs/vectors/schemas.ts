/** Shapes of the signed statements. `static/schemas/key-trees.json` is made from these. */
import { z } from 'zod';

const did = z.string().regex(/^did:syr:z[1-9A-HJ-NP-Za-km-z]+$/);
const key = z
	.string()
	.regex(/^z6Mk[1-9A-HJ-NP-Za-km-z]+$/)
	.describe('Ed25519 public key as multibase');
const id = z
	.string()
	.regex(/^sha256-[A-Za-z0-9_-]{43}$/)
	.describe('SHA-256 of the canonical statement without its signature');
const signature = z
	.string()
	.regex(/^z[1-9A-HJ-NP-Za-km-z]+$/)
	.describe('Ed25519 signature as multibase');
const origin = z
	.string()
	.regex(/^https:\/\/[a-z0-9.:[\]-]+$/)
	.describe('Origin of a site, such as https://chat.example');
const time = z.iso.datetime();
const nonce = z.string().min(16).max(64);

export const schemas = {
	Grant: z
		.strictObject({
			type: z.literal('slyng.grant/0.1'),
			did: did.describe('The identity at the top of the tree'),
			issuer: key.describe('The key that signs this grant'),
			parent: id.nullable().describe('The grant of the issuer. Null if the issuer is the root key'),
			key: key.describe('The key that gets the abilities'),
			holder: z.strictObject({
				kind: z.enum(['site', 'device', 'bot', 'person']),
				id: z.string().max(256)
			}),
			host: origin.describe('Where to ask about the status of this grant'),
			sites: z
				.array(z.union([origin, z.literal('*')]))
				.min(1)
				.max(20),
			servers: z.array(z.string()).min(1).max(100).optional(),
			abilities: z.array(z.string().max(64)).min(1).max(100),
			depth: z.number().int().min(0).max(5).describe('How many levels of keys may follow'),
			issued_at: time,
			expires_at: time.nullable().describe('Null means until it is revoked'),
			nonce,
			signature
		})
		.meta({ description: 'One key gives another a part of what it may do' }),
	Revocation: z
		.strictObject({
			type: z.literal('slyng.revocation/0.1'),
			did,
			grant: id,
			issuer: key.describe('The key itself, or any key above it'),
			mode: z.enum(['ended', 'compromised']),
			revoked_at: time,
			since: time.optional().describe('Only for compromised: from when nothing can be trusted'),
			signature
		})
		.meta({ description: 'Ends a grant and everything below it' }),
	Status: z
		.strictObject({
			type: z.literal('slyng.status/0.1'),
			grant: id,
			state: z.enum(['active', 'expired', 'revoked', 'unknown']),
			host: origin,
			host_key: key,
			checked_at: time,
			valid_until: time,
			signature
		})
		.meta({ description: "A host's signed answer about one grant" }),
	Action: z
		.strictObject({
			type: z.literal('slyng.action/0.1'),
			did: did.describe('The person this is done for'),
			key,
			grant: id,
			site: origin,
			action: z.string().max(64),
			target: z.record(z.string(), z.string()),
			body_hash: id.nullable().describe('SHA-256 of the canonical body. Null if there is none'),
			issued_at: time,
			nonce,
			signature
		})
		.meta({ description: 'Something a key does, once' }),
	Receipt: z
		.strictObject({
			type: z.literal('slyng.receipt/0.1'),
			action: id,
			site: origin,
			site_key: key,
			received_at: time,
			signature
		})
		.meta({ description: 'The site saw this action at this time, and accepted it' }),
	GrantRequest: z
		.strictObject({
			type: z.literal('slyng.grant-request/0.1'),
			bot: did.describe("The bot's own identity"),
			key: key.describe('A key the bot made for this'),
			site: origin,
			person: z
				.string()
				.regex(/^(pid_[A-Za-z0-9_-]{43}|did:syr:z[1-9A-HJ-NP-Za-km-z]+)$/)
				.describe('Who is asked: their private ID, or their DID if the bot knows it'),
			identity: z.enum(['private', 'server', 'site', 'root']),
			abilities: z
				.array(
					z.strictObject({
						id: z.string().max(64),
						why: z.string().min(1).max(200),
						required: z.boolean()
					})
				)
				.max(50),
			servers: z.array(z.string()).max(100).optional(),
			depth: z.number().int().min(0).max(2).describe('How many levels of keys it wants to add'),
			suggested_days: z.number().int().min(1).max(90).nullable(),
			return_to: z
				.string()
				.regex(/^https:\/\//)
				.optional(),
			state: z.string().max(512).optional(),
			issued_at: time,
			expires_at: time,
			nonce,
			signature
		})
		.meta({ description: 'A bot asks a person for a grant' })
};

export const jsonSchema = () => ({
	$schema: 'https://json-schema.org/draft/2020-12/schema',
	$id: 'https://docs.slyng.gg/schemas/key-trees.json',
	title: 'Slyng key trees, version 0.1',
	description: 'Planned for Slyng 1.4, may change.',
	$defs: Object.fromEntries(
		Object.entries(schemas).map(([name, schema]) => {
			const { $schema: _, ...rest } = z.toJSONSchema(schema, { io: 'input' });
			return [name, rest];
		})
	)
});
