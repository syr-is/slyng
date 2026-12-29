import { createHmac, randomBytes } from 'node:crypto';

/** RFC 6238 one-time codes, with the settings every authenticator app uses. */
const PERIOD_SECONDS = 30;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const newTotpSecret = (): Buffer => randomBytes(20);

/** The form people type into an authenticator app by hand. */
export function base32(bytes: Uint8Array): string {
	const bits = [...bytes].map((b) => b.toString(2).padStart(8, '0')).join('');
	return bits.replace(/.{1,5}/g, (five) => BASE32[parseInt(five.padEnd(5, '0'), 2)]);
}

export function totpUrl(secret: Uint8Array, issuer: string, account: string): string {
	const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
	return `otpauth://totp/${label}?secret=${base32(secret)}&issuer=${encodeURIComponent(issuer)}`;
}

export function totpCode(secret: Uint8Array, step: number): string {
	const counter = Buffer.alloc(8);
	counter.writeBigUInt64BE(BigInt(step));
	const mac = createHmac('sha1', secret).update(counter).digest();
	const value = mac.readUInt32BE(mac[19] & 0xf) & 0x7fffffff;
	return String(value % 1_000_000).padStart(6, '0');
}

/**
 * The time step a code belongs to, or null if it's wrong. One step either way
 * is allowed for clocks that are a little off.
 */
export function matchTotp(secret: Uint8Array, code: string, now = Date.now()): number | null {
	const typed = code.replace(/\s/g, '');
	const current = Math.floor(now / 1000 / PERIOD_SECONDS);
	return (
		[current, current - 1, current + 1].find((step) => totpCode(secret, step) === typed) ?? null
	);
}
