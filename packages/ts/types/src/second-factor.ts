import { z } from 'zod';

export const SecondFactorMethodSchema = z.enum(['totp', 'passkey', 'backup']);
export type SecondFactorMethod = z.infer<typeof SecondFactorMethodSchema>;

/** Goes along with the password on anything that opens the identity key. */
export const SecondFactorProofSchema = z.discriminatedUnion('method', [
	z.object({ method: z.literal('totp'), code: z.string().max(20) }),
	z.object({ method: z.literal('backup'), code: z.string().max(40) }),
	z.object({ method: z.literal('passkey'), response: z.looseObject({ id: z.string().max(2048) }) })
]);
export type SecondFactorProof = z.infer<typeof SecondFactorProofSchema>;

/** Merge into a request schema that also carries a password or recovery code. */
export const SecondFactorField = { second_factor: SecondFactorProofSchema.optional() };

export const SECOND_FACTOR_REQUIRED = 'second_factor_required';

/** The refusal sent when the proof is missing or wrong. */
export const SecondFactorRequiredSchema = z.object({
	code: z.literal(SECOND_FACTOR_REQUIRED),
	message: z.string(),
	methods: z.array(SecondFactorMethodSchema),
	/** Options for `navigator.credentials.get`, when there is a passkey. */
	passkey: z.looseObject({ challenge: z.string() }).optional()
});
export type SecondFactorRequired = z.infer<typeof SecondFactorRequiredSchema>;

export const SecondFactorSchema = z.object({
	id: z.string(),
	method: z.enum(['totp', 'passkey']),
	name: z.string(),
	created_at: z.string(),
	last_used_at: z.string().nullable()
});
export type SecondFactor = z.infer<typeof SecondFactorSchema>;

export const SecondFactorStatusSchema = z.object({
	factors: z.array(SecondFactorSchema),
	backup_codes_left: z.number().int()
});
export type SecondFactorStatus = z.infer<typeof SecondFactorStatusSchema>;

export const TotpSetupSchema = z.object({ secret: z.string(), url: z.string() });
export type TotpSetup = z.infer<typeof TotpSetupSchema>;

export const TotpConfirmSchema = z.object({
	code: z.string().regex(/^\s*\d{3}\s?\d{3}\s*$/, 'Enter the 6 digits from your app')
});
export type TotpConfirm = z.infer<typeof TotpConfirmSchema>;

export const PasskeyAddSchema = z.object({
	name: z.string().trim().min(1).max(60),
	response: z.looseObject({ id: z.string().max(2048) })
});
export type PasskeyAdd = z.infer<typeof PasskeyAddSchema>;

/** Sent once. Empty when the account already had codes. */
export const BackupCodesSchema = z.object({ backup_codes: z.array(z.string()) });
export type BackupCodes = z.infer<typeof BackupCodesSchema>;
