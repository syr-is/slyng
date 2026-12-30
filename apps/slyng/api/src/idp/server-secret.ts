import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

/**
 * Small values kept safe with a key from the server's own configuration, so a
 * copy of the database alone doesn't reveal them. `use` keeps keys for
 * different jobs apart.
 */
const keyFor = (secret: string, use: string) =>
	Buffer.from(hkdfSync('sha256', secret, '', `slyng:${use}`, 32));

export function seal(secret: string, use: string, data: Uint8Array): string {
	const iv = randomBytes(12);
	const cipher = createCipheriv('aes-256-gcm', keyFor(secret, use), iv);
	const body = Buffer.concat([cipher.update(data), cipher.final()]);
	return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

export function unseal(secret: string, use: string, sealed: string): Buffer {
	const raw = Buffer.from(sealed, 'base64url');
	const decipher = createDecipheriv('aes-256-gcm', keyFor(secret, use), raw.subarray(0, 12), {
		authTagLength: 16
	});
	decipher.setAuthTag(raw.subarray(12, 28));
	return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
}

export function keyedHash(secret: string, use: string, value: string): string {
	return createHmac('sha256', keyFor(secret, use)).update(value).digest('base64url');
}
