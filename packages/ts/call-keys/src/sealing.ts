/** Building blocks shared by encrypted calls and encrypted messages. */

import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { fromBase64Url, toBase64Url } from './base64url';

const CURVE = { name: 'ECDH', namedCurve: 'P-256' } as const;
const NONCE_BYTES = 12;
const utf8 = new TextEncoder();

/** Bytes that `sealTo` puts in front: what the ML-KEM secret is opened with. */
const CIPHERTEXT_BYTES = ml_kem768.lengths.cipherText as number;

export interface SealingKeyPair {
	privateKey: CryptoKey;
	/** Half of what others need to seal something for you. */
	publicKey: string;
}

export async function createSealingKeyPair(): Promise<SealingKeyPair> {
	const pair = await crypto.subtle.generateKey(CURVE, false, ['deriveBits']);
	const raw = await crypto.subtle.exportKey('raw', pair.publicKey);
	return { privateKey: pair.privateKey, publicKey: toBase64Url(new Uint8Array(raw)) };
}

export interface KemKeyPair {
	secretKey: Uint8Array<ArrayBuffer>;
	/** The other half, 1,184 bytes. */
	publicKey: Uint8Array<ArrayBuffer>;
}

export function createKemKeyPair(): KemKeyPair {
	const { secretKey, publicKey } = ml_kem768.keygen();
	return { secretKey: secretKey.slice(), publicKey: publicKey.slice() };
}

export const hashOf = async (bytes: Uint8Array<ArrayBuffer>) =>
	toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));

async function ecdh(mine: SealingKeyPair, theirs: string): Promise<Uint8Array<ArrayBuffer>> {
	const publicKey = await crypto.subtle.importKey('raw', fromBase64Url(theirs), CURVE, false, []);
	const algorithm = { name: 'ECDH', public: publicKey };
	return new Uint8Array(await crypto.subtle.deriveBits(algorithm, mine.privateKey, 256));
}

async function deriveKey(secret: Uint8Array<ArrayBuffer>, info: string[]): Promise<CryptoKey> {
	const material = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
	return crypto.subtle.deriveKey(
		{
			name: 'HKDF',
			hash: 'SHA-256',
			salt: new Uint8Array(),
			info: utf8.encode(info.join('\n'))
		},
		material,
		{ name: 'AES-GCM', length: 256 },
		false,
		['encrypt', 'decrypt']
	);
}

/** Both secrets go in, so whoever wants the key has to break both algorithms. */
async function hybridKey(
	classic: Uint8Array<ArrayBuffer>,
	pq: Uint8Array,
	info: string[]
): Promise<CryptoKey> {
	const secret = new Uint8Array(classic.length + pq.length);
	secret.set(classic);
	secret.set(pq, classic.length);
	return deriveKey(secret, info);
}

/** For one person only, with an ML-KEM secret that is new every time. */
export async function sealTo(
	mine: SealingKeyPair,
	theirs: { publicKey: string; kemKey: Uint8Array<ArrayBuffer> },
	purpose: string,
	context: string,
	plain: Uint8Array<ArrayBuffer>
): Promise<Uint8Array<ArrayBuffer>> {
	const { cipherText, sharedSecret } = ml_kem768.encapsulate(theirs.kemKey);
	const ciphertext = cipherText.slice();
	const key = await hybridKey(await ecdh(mine, theirs.publicKey), sharedSecret, [
		purpose,
		mine.publicKey,
		theirs.publicKey,
		await hashOf(theirs.kemKey),
		await hashOf(ciphertext)
	]);
	const sealed = await seal(key, context, plain);
	const out = new Uint8Array(ciphertext.length + sealed.length);
	out.set(ciphertext);
	out.set(sealed, ciphertext.length);
	return out;
}

/** Throws unless `theirs` sealed it for us, for this purpose and context. */
export async function openFrom(
	mine: SealingKeyPair & { kem: KemKeyPair },
	theirs: string,
	purpose: string,
	context: string,
	message: Uint8Array
): Promise<Uint8Array<ArrayBuffer>> {
	const ciphertext = message.slice(0, CIPHERTEXT_BYTES);
	const secret = ml_kem768.decapsulate(ciphertext, mine.kem.secretKey);
	const key = await hybridKey(await ecdh(mine, theirs), secret, [
		purpose,
		theirs,
		mine.publicKey,
		await hashOf(mine.kem.publicKey),
		await hashOf(ciphertext)
	]);
	return open(key, context, message.slice(CIPHERTEXT_BYTES));
}

/**
 * How things were sealed before ML-KEM, only to open what is left of that.
 * Nothing new may be sealed with it.
 */
export async function deriveOldSharedKey(
	mine: SealingKeyPair,
	theirs: string,
	purpose: string
): Promise<CryptoKey> {
	return deriveKey(await ecdh(mine, theirs), [purpose, ...[mine.publicKey, theirs].sort()]);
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
