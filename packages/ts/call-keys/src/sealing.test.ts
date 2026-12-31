import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { describe, expect, it } from 'vitest';
import { fromBase64Url, toBase64Url } from './base64url';
import nist from './ml-kem.vectors.json';
import {
	createKemKeyPair,
	createSealingKeyPair,
	hashOf,
	openFrom,
	sealTo,
	type SealingKeyPair
} from './sealing';
import made from './sealing.vector.json';

const hex = (text: string) => Uint8Array.from(text.match(/../g) ?? [], (b) => parseInt(b, 16));
const toHex = (bytes: Uint8Array) =>
	Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (bytes: Uint8Array) =>
	toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice())));
const utf8 = new TextEncoder();

describe("ML-KEM-768 gives NIST's own results", () => {
	it.each(nist.keygen)('for making keys, $tcId', async ({ seed, ek_sha256, dk_sha256 }) => {
		const { publicKey, secretKey } = ml_kem768.keygen(hex(seed));
		expect(await sha256(publicKey)).toBe(ek_sha256);
		expect(await sha256(secretKey)).toBe(dk_sha256);
	});

	it.each(nist.encapsulation)('for encapsulating, $tcId', async ({ ek, m, c_sha256, k }) => {
		const { cipherText, sharedSecret } = ml_kem768.encapsulate(hex(ek), hex(m));
		expect(await sha256(cipherText)).toBe(c_sha256);
		expect(toHex(sharedSecret)).toBe(k);
	});

	// One of them was tampered with, which has to give a secret that opens nothing.
	it.each(nist.decapsulation)('for opening, $tcId', ({ dk, c, k }) => {
		expect(toHex(ml_kem768.decapsulate(hex(c), hex(dk)))).toBe(k);
	});
});

async function person() {
	return { ...(await createSealingKeyPair()), kem: createKemKeyPair() };
}
const receiver = (p: Awaited<ReturnType<typeof person>>) => ({
	publicKey: p.publicKey,
	kemKey: p.kem.publicKey
});

describe('sealing with both kinds of keys', () => {
	it('opens what OpenSSL sealed', async () => {
		const { receiver: to, sender, purpose, context, message } = made;
		const kem = ml_kem768.keygen(fromBase64Url(made.kem_seed));
		expect(await hashOf(kem.publicKey.slice())).toBe(made.kem_public_hash);
		const mine: SealingKeyPair = {
			publicKey: to.public,
			privateKey: await crypto.subtle.importKey(
				'jwk',
				to.private,
				{ name: 'ECDH', namedCurve: 'P-256' },
				false,
				['deriveBits']
			)
		};
		const keys = {
			...mine,
			kem: { publicKey: kem.publicKey.slice(), secretKey: kem.secretKey.slice() }
		};
		const plain = await openFrom(keys, sender.public, purpose, context, fromBase64Url(message));
		expect(new TextDecoder().decode(plain)).toBe(made.plain);
	});

	it('needs both private keys', async () => {
		const [maren, teo, mallory] = await Promise.all([person(), person(), person()]);
		const plain = utf8.encode('a key');
		const sealed = await sealTo(maren, receiver(teo), 'test', 'here', plain);
		expect(await openFrom(teo, maren.publicKey, 'test', 'here', sealed)).toEqual(plain);

		const attempts = [
			// Broke P-256 only, then ML-KEM only.
			{ ...mallory, privateKey: teo.privateKey, publicKey: teo.publicKey },
			{ ...mallory, kem: teo.kem },
			// Has the ML-KEM secret, but takes itself for the other person.
			{ ...mallory, kem: teo.kem, publicKey: teo.publicKey },
			// The right secrets with another public ML-KEM key.
			{ ...teo, kem: { ...teo.kem, publicKey: mallory.kem.publicKey } }
		];
		for (const keys of attempts) {
			await expect(openFrom(keys, maren.publicKey, 'test', 'here', sealed)).rejects.toThrow();
		}
	});

	it('is for one sender, purpose and context, and cannot be changed', async () => {
		const [maren, teo, mallory] = await Promise.all([person(), person(), person()]);
		const sealed = await sealTo(maren, receiver(teo), 'test', 'here', utf8.encode('a key'));
		const open = (message = sealed, from = maren.publicKey, purpose = 'test', context = 'here') =>
			openFrom(teo, from, purpose, context, message);
		await expect(open(sealed, mallory.publicKey)).rejects.toThrow();
		await expect(open(sealed, maren.publicKey, 'other')).rejects.toThrow();
		await expect(open(sealed, maren.publicKey, 'test', 'there')).rejects.toThrow();
		await expect(open(sealed.slice(1))).rejects.toThrow();
		await expect(open(sealed.slice(0, 1088))).rejects.toThrow();
		for (const at of [0, 1087, 1088, sealed.length - 1]) {
			const changed = sealed.slice();
			changed[at] ^= 1;
			await expect(open(changed)).rejects.toThrow();
		}
	});

	it('uses a new ciphertext each time', async () => {
		const [maren, teo] = await Promise.all([person(), person()]);
		const seals = await Promise.all(
			[1, 2].map(() => sealTo(maren, receiver(teo), 'test', 'here', utf8.encode('a key')))
		);
		expect(toBase64Url(seals[0].slice(0, 1088))).not.toBe(toBase64Url(seals[1].slice(0, 1088)));
	});

	it('refuses an ML-KEM key that is not one', async () => {
		const maren = await person();
		const to = { publicKey: maren.publicKey, kemKey: new Uint8Array(1184).fill(255) };
		await expect(sealTo(maren, to, 'test', 'here', utf8.encode('a key'))).rejects.toThrow();
		to.kemKey = new Uint8Array(10);
		await expect(sealTo(maren, to, 'test', 'here', utf8.encode('a key'))).rejects.toThrow();
	});
});
