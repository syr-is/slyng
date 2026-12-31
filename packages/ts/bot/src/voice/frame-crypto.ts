/**
 * Encrypts and decrypts single frames of audio and video exactly as
 * livekit-client does in the apps: AES-256-GCM, the key derived with HKDF.
 *
 * LiveKit's own Node library can't do this. It always derives 128-bit keys and
 * has no option for the 256 bits the apps use.
 *
 *   clear bytes | ciphertext | tag (16) | nonce (12) | 12 | key index
 */

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { KEYRING, type MediaKey } from '@slyng/call-keys';

const SALT = 'LKFrameEncryptionKey';
const INFO = new Uint8Array(128);
const TAG_BYTES = 16;
const NONCE_BYTES = 12;
const TRAILER_BYTES = NONCE_BYTES + 2;

export type Kind = 'audio' | 'video';

/** VP8 marks a keyframe in the lowest bit of its first byte. */
export const isKeyframe = (frame: Uint8Array) => (frame[0] & 1) === 0;

/** The start of a frame stays readable, so the server can tell keyframes. */
const clearBytes = (kind: Kind, frame: Uint8Array) =>
	kind === 'audio' ? 1 : isKeyframe(frame) ? 10 : 3;

export function deriveFrameKey(key: Uint8Array): Buffer {
	return Buffer.from(hkdfSync('sha256', key, SALT, INFO, 32));
}

export class FrameCrypto {
	private own?: { index: number; key: Buffer };
	private readonly theirs = new Map<string, Buffer[]>();
	/** Never the same twice for one key, so random start plus a counter. */
	private readonly noncePrefix = randomBytes(4);
	private sent = 0n;

	setOwnKey({ epoch, bytes }: MediaKey): void {
		this.own = { index: epoch % KEYRING, key: deriveFrameKey(bytes) };
	}

	setKey(did: string, { epoch, bytes }: MediaKey): void {
		const ring = this.theirs.get(did) ?? [];
		ring[epoch % KEYRING] = deriveFrameKey(bytes);
		this.theirs.set(did, ring);
	}

	encrypt(kind: Kind, frame: Uint8Array): Buffer {
		if (!this.own) throw new Error('No key to encrypt with');
		const clear = frame.subarray(0, clearBytes(kind, frame));
		const nonce = Buffer.alloc(NONCE_BYTES);
		this.noncePrefix.copy(nonce);
		nonce.writeBigUInt64BE(this.sent++, 4);
		const cipher = createCipheriv('aes-256-gcm', this.own.key, nonce).setAAD(clear);
		return Buffer.concat([
			clear,
			cipher.update(frame.subarray(clear.length)),
			cipher.final(),
			cipher.getAuthTag(),
			nonce,
			Buffer.from([NONCE_BYTES, this.own.index])
		]);
	}

	/** Null for anything that wasn't encrypted by this person with a key we have. */
	decrypt(did: string, kind: Kind, frame: Uint8Array): Buffer | null {
		if (!frame.length) return null;
		const clear = frame.subarray(0, clearBytes(kind, frame));
		const end = frame.length - TRAILER_BYTES;
		if (end < clear.length + TAG_BYTES || frame[frame.length - 2] !== NONCE_BYTES) return null;
		const key = this.theirs.get(did)?.[frame[frame.length - 1]];
		if (!key) return null;
		const nonce = frame.subarray(end, end + NONCE_BYTES);
		try {
			const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES })
				.setAAD(clear)
				.setAuthTag(frame.subarray(end - TAG_BYTES, end));
			return Buffer.concat([
				clear,
				decipher.update(frame.subarray(clear.length, end - TAG_BYTES)),
				decipher.final()
			]);
		} catch {
			return null;
		}
	}
}
