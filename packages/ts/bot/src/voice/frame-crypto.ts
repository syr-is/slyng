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
export type VideoCodec = 'vp8' | 'vp9' | 'h264';

const KEY_SLICE = 5;
const START_CODE = Buffer.from([0, 0, 0, 1]);
const typeOf = (unit: Uint8Array) => unit[0] & 0x1f;
/** A piece of the picture itself, and not something about it. */
const isSlice = (unit: Uint8Array) => typeOf(unit) === 1 || typeOf(unit) === KEY_SLICE;

/** The units of an H.264 frame, without the codes that each starts with. */
export function h264Units(frame: Uint8Array): Buffer[] {
	const data = Buffer.from(frame.buffer, frame.byteOffset, frame.length);
	const units: Buffer[] = [];
	let from = -1;
	for (let at = data.indexOf(START_CODE.subarray(1)); at >= 0; ) {
		// Some codes have one more zero in front.
		if (from >= 0) units.push(data.subarray(from, data[at - 1] === 0 ? at - 1 : at));
		from = at + 3;
		at = data.indexOf(START_CODE.subarray(1), from);
	}
	if (from >= 0) units.push(data.subarray(from));
	return units.filter((unit) => unit.length);
}

/** Whether a picture can be shown without the ones before it. */
export function isKeyframe(frame: Uint8Array, codec: VideoCodec = 'vp8'): boolean {
	if (codec === 'vp8') return (frame[0] & 1) === 0;
	// Neither a repeated picture nor one that builds on others.
	if (codec === 'vp9') return (frame[0] & 0x0c) === 0;
	return h264Units(frame).some((unit) => typeOf(unit) === KEY_SLICE);
}

/** The start of a frame stays readable, so the server can tell keyframes. */
const clearBytes = (kind: Kind, frame: Uint8Array) =>
	kind === 'audio' ? 1 : isKeyframe(frame) ? 10 : 3;

/** Nothing in a unit may look like the start of another. */
function escapeUnit(data: Buffer): Buffer {
	const out = Buffer.allocUnsafe(Math.ceil(data.length * 1.5));
	let length = 0;
	let zeros = 0;
	for (const byte of data) {
		if (zeros === 2 && byte <= 3) {
			out[length++] = 3;
			zeros = 0;
		}
		out[length++] = byte;
		zeros = byte === 0 ? zeros + 1 : 0;
	}
	return out.subarray(0, length);
}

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

	encrypt(kind: Kind, frame: Uint8Array, codec: VideoCodec = 'vp8'): Buffer {
		if (kind === 'audio' || codec === 'vp8') return this.seal(frame, clearBytes(kind, frame));
		if (codec === 'vp9') return this.seal(frame, 0);
		// Apps put four byte codes in front of every unit, and what isn't
		// encrypted has to be the same there.
		const units = h264Units(frame).flatMap((unit) => [START_CODE, unit]);
		const slice = units.findIndex((unit) => unit !== START_CODE && isSlice(unit));
		if (slice < 0) throw new Error('This is not an H.264 frame with start codes');
		const clear = units.slice(0, slice).reduce((sum, { length }) => sum + length, 2);
		const whole = Buffer.concat(units);
		let sealed = this.seal(whole, clear);
		// Browsers look for the number of the picture's settings in the first
		// encrypted byte, and refuse keyframes with a wrong one. With this bit
		// set they read 0, which is the right one. Each try has its own nonce.
		while (isKeyframe(frame, codec) && !(sealed[clear] & 0x80)) sealed = this.seal(whole, clear);
		return Buffer.concat([sealed.subarray(0, clear), escapeUnit(sealed.subarray(clear))]);
	}

	private seal(frame: Uint8Array, clearLength: number): Buffer {
		if (!this.own) throw new Error('No key to encrypt with');
		const clear = frame.subarray(0, clearLength);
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
