import { createHash, randomBytes } from 'node:crypto';

/** A secret for a program to hold. Only its hash is stored. */
export function newToken(prefix = ''): { token: string; token_hash: string } {
	const token = prefix + randomBytes(32).toString('base64url');
	return { token, token_hash: hashToken(token) };
}

/** A plain hash is enough: unlike a password, the token can't be guessed. */
export const hashToken = (token: string): string =>
	createHash('sha256').update(token).digest('hex');
