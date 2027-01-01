import { sha256 } from '@noble/hashes/sha2.js';

/** RFC 8785: the same value is always the same text, whoever writes it. */
export function canonicalize(value: unknown): string {
	if (value === null || typeof value === 'boolean') return String(value);
	if (typeof value === 'string') {
		// Throws for half a character, which has no bytes that everyone agrees on.
		encodeURIComponent(value);
		return JSON.stringify(value);
	}
	if (typeof value === 'number') {
		if (!Number.isFinite(value)) throw new TypeError(`${value} has no form in JSON`);
		return JSON.stringify(value);
	}
	if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
	if (typeof value === 'object') {
		const members = Object.entries(value)
			.filter(([, member]) => member !== undefined)
			// By UTF-16 units, which is what comparing strings does here.
			.sort(([a], [b]) => (a < b ? -1 : 1))
			.map(([name, member]) => `${canonicalize(name)}:${canonicalize(member)}`);
		return `{${members.join(',')}}`;
	}
	throw new TypeError(`a ${typeof value} has no form in JSON`);
}

export const utf8 = (text: string) => new TextEncoder().encode(text);

export function toBase64Url(bytes: Uint8Array): string {
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
	const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
	return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

/** `sha256-` and the hash of a text. */
export const hashOf = (text: string) => `sha256-${toBase64Url(sha256(utf8(text)))}`;

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** Base58 with a `z` in front, as keys and signatures are written. */
export function encodeMultibase(bytes: Uint8Array): string {
	let value = 0n;
	for (const byte of bytes) value = value * 256n + BigInt(byte);
	let text = '';
	for (; value > 0n; value /= 58n) text = ALPHABET[Number(value % 58n)] + text;
	const zeros = bytes.findIndex((byte) => byte !== 0);
	return `z${'1'.repeat(zeros < 0 ? bytes.length : zeros)}${text}`;
}

/** Throws unless it is the one proper spelling of `length` bytes. */
export function decodeMultibase(text: string, length: number): Uint8Array {
	// Longer ones would only take time.
	if (text[0] !== 'z' || text.length > length * 2) throw new TypeError('not multibase');
	let value = 0n;
	for (const letter of text.slice(1)) {
		const digit = ALPHABET.indexOf(letter);
		if (digit < 0) throw new TypeError('not multibase');
		value = value * 58n + BigInt(digit);
	}
	const bytes = new Uint8Array(length);
	for (let i = length - 1; i >= 0; i--, value >>= 8n) bytes[i] = Number(value & 255n);
	if (value || encodeMultibase(bytes) !== text) throw new TypeError('not multibase');
	return bytes;
}

/** Says that an Ed25519 public key follows. */
const ED25519 = [0xed, 0x01];

export const encodeKey = (publicKey: Uint8Array) =>
	encodeMultibase(Uint8Array.from([...ED25519, ...publicKey]));

export function decodeKey(key: string): Uint8Array {
	const bytes = decodeMultibase(key, 34);
	if (bytes[0] !== ED25519[0] || bytes[1] !== ED25519[1]) throw new TypeError('not Ed25519');
	return bytes.subarray(2);
}
