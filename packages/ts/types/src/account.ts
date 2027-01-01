import { z } from 'zod';
import { LocalPasswordSchema } from './idp.js';
import { SecondFactorStatusSchema } from './second-factor.js';

/** What the security settings need to know about the signed-in account. */
export const AccountSecuritySchema = SecondFactorStatusSchema.extend({
	/** False when the key lives on the person's own device: no password here. */
	has_password: z.boolean(),
	recovery_code_created_at: z.string().nullable()
});
export type AccountSecurity = z.infer<typeof AccountSecuritySchema>;

const confirmed = <T extends { new_password: string; confirm_password: string }>(data: T) =>
	data.new_password === data.confirm_password;
const mismatch = { path: ['confirm_password'], message: "Passwords don't match" };

export const PasswordChangeSchema = z.object({
	current_password: z.string().min(1, 'Enter your current password').max(1024),
	new_password: LocalPasswordSchema.max(1024)
});
export type PasswordChange = z.infer<typeof PasswordChangeSchema>;
export const PasswordChangeFormSchema = PasswordChangeSchema.extend({
	confirm_password: z.string()
}).refine(confirmed, mismatch);

export const PasswordConfirmSchema = z.object({
	password: z.string().min(1, 'Enter your password').max(1024)
});
export type PasswordConfirm = z.infer<typeof PasswordConfirmSchema>;

export const AccountRecoverSchema = z.object({
	username: z.string().min(1, 'Enter your username').max(64),
	recovery_code: z.string().min(1, 'Enter your recovery code').max(100),
	new_password: LocalPasswordSchema.max(1024)
});
export type AccountRecover = z.infer<typeof AccountRecoverSchema>;
export const AccountRecoverFormSchema = AccountRecoverSchema.extend({
	confirm_password: z.string()
}).refine(confirmed, mismatch);

/** Sent once, when a code is made. The server keeps no readable copy. */
export const RecoveryCodeSchema = z.object({ recovery_code: z.string() });
export type RecoveryCode = z.infer<typeof RecoveryCodeSchema>;

export const AccountDeletionSchema = PasswordConfirmSchema.extend({
	/** Also erase what they wrote in channels and direct messages here. */
	delete_messages: z.boolean().default(false)
});
export type AccountDeletion = z.infer<typeof AccountDeletionSchema>;

/** What stands in the way: servers to hand over or delete first. */
export const AccountDeletionCheckSchema = z.object({
	owned_servers: z.array(z.object({ id: z.string(), name: z.string() })),
	/** Teams of bot makers with no other owner. */
	owned_teams: z.array(z.object({ id: z.string(), name: z.string() })).optional()
});
export type AccountDeletionCheck = z.infer<typeof AccountDeletionCheckSchema>;
