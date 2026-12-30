/** Building blocks shared by encrypted calls and encrypted messages. */

import { fromBase64Url, toBase64Url } from '@slyng/types';

const CURVE = { name: 'ECDH', namedCurve: 'P-256' } as const;
const NONCE_BYTES = 12;
const utf8 = new TextEncoder();

export interface SealingKeyPair {
	privateKey: CryptoKey;
	/** What others need to seal something for you. */
	publicKey: string;
}

export async function createSealingKeyPair(): Promise<SealingKeyPair> {
	const pair = await crypto.subtle.generateKey(CURVE, false, ['deriveBits']);
	const raw = await crypto.subtle.exportKey('raw', pair.publicKey);
	return { privateKey: pair.privateKey, publicKey: toBase64Url(new Uint8Array(raw)) };
}

/** The key two people share. Both get the same one, and nobody else can. */
export async function deriveSharedKey(
	mine: SealingKeyPair,
	theirs: string,
	purpose: string
): Promise<CryptoKey> {
	const publicKey = await crypto.subtle.importKey('raw', fromBase64Url(theirs), CURVE, false, []);
	const secret = await crypto.subtle.deriveBits(
		{ name: 'ECDH', public: publicKey },
		mine.privateKey,
		256
	);
	const material = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
	return crypto.subtle.deriveKey(
		{
			name: 'HKDF',
			hash: 'SHA-256',
			salt: new Uint8Array(),
			info: utf8.encode(`${purpose}\n${[mine.publicKey, theirs].sort().join('\n')}`)
		},
		material,
		{ name: 'AES-GCM', length: 256 },
		false,
		['encrypt', 'decrypt']
	);
}

/** `context` isn't secret or sent along: opening fails unless it is the same. */
export async function seal(
	key: CryptoKey,
	context: string,
	plain: Uint8Array<ArrayBuffer>
): Promise<Uint8Array<ArrayBuffer>> {
	const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
	const sealed = await crypto.subtle.encrypt(
		{ name: 'AES-GCM', iv: nonce, additionalData: utf8.encode(context) },
		key,
		plain
	);
	const out = new Uint8Array(NONCE_BYTES + sealed.byteLength);
	out.set(nonce);
	out.set(new Uint8Array(sealed), NONCE_BYTES);
	return out;
}

export async function open(
	key: CryptoKey,
	context: string,
	sealed: Uint8Array
): Promise<Uint8Array<ArrayBuffer>> {
	const plain = await crypto.subtle.decrypt(
		{
			name: 'AES-GCM',
			iv: sealed.slice(0, NONCE_BYTES),
			additionalData: utf8.encode(context)
		},
		key,
		sealed.slice(NONCE_BYTES)
	);
	return new Uint8Array(plain);
}

/** Groups of five digits for people to compare. */
export async function digits(lines: string[], groups: number): Promise<string[]> {
	const digest = await crypto.subtle.digest('SHA-512', utf8.encode(lines.join('\n')));
	const bytes = new Uint8Array(digest);
	return Array.from({ length: groups }, (_, group) => {
		const value = bytes
			.slice(group * 5, group * 5 + 5)
			.reduce((total, byte) => total * 256 + byte, 0);
		return String(value % 100_000).padStart(5, '0');
	});
}
