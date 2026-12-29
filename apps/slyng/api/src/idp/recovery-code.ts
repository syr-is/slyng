import { randomBytes } from 'node:crypto';

/** Crockford base32: no I, L, O or U, so a handwritten code reads back. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function randomCode(length: number): string {
	const chars = [...randomBytes(length)].map((b) => ALPHABET[b & 31]).join('');
	return chars.match(/.{4}/g)!.join('-');
}

/** 140 random bits, far beyond guessing even with a copy of the database. */
export const generateRecoveryCode = () => randomCode(28);

/** The form used as the encryption password: no dashes, common misreadings fixed. */
export function normaliseRecoveryCode(input: string): string {
	return input
		.toUpperCase()
		.replace(/[^0-9A-Z]/g, '')
		.replace(/O/g, '0')
		.replace(/[IL]/g, '1');
}
