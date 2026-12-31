import { createMediaKey } from '@slyng/call-keys';
import { describe, expect, it } from 'vitest';
import { FrameCrypto, type Kind } from '../../src/voice/frame-crypto';

/** What livekit-client's worker does with a key, using the browser's own crypto. */
async function browserKey(bytes: Uint8Array<ArrayBuffer>) {
	const material = await crypto.subtle.importKey('raw', bytes, 'HKDF', false, ['deriveKey']);
	return crypto.subtle.deriveKey(
		{
			name: 'HKDF',
			salt: new TextEncoder().encode('LKFrameEncryptionKey'),
			hash: 'SHA-256',
			info: new ArrayBuffer(128)
		},
		material,
		{ name: 'AES-GCM', length: 256 },
		false,
		['encrypt', 'decrypt']
	);
}

const keyframe = Buffer.from(Array.from({ length: 200 }, (_, i) => (i * 7) & 0xfe));
const delta = Buffer.from(keyframe).fill(1, 0, 1);
const cases: [string, Kind, Buffer, number][] = [
	['sound', 'audio', keyframe, 1],
	['a keyframe', 'video', keyframe, 10],
	['any other frame', 'video', delta, 3]
];

describe('FrameCrypto', () => {
	it.each(cases)('writes %s the way a browser reads it', async (_, kind, frame, clear) => {
		const key = createMediaKey(18);
		const bot = new FrameCrypto();
		bot.setOwnKey(key);
		const sealed = new Uint8Array(bot.encrypt(kind, frame));
		expect([...sealed.slice(-2)]).toEqual([12, 2]);
		const plain = await crypto.subtle.decrypt(
			{ name: 'AES-GCM', iv: sealed.slice(-14, -2), additionalData: sealed.slice(0, clear) },
			await browserKey(key.bytes),
			sealed.slice(clear, -14)
		);
		expect(Buffer.from(plain)).toEqual(frame.subarray(clear));
	});

	it.each(cases)('reads %s from a browser', async (_, kind, frame, clear) => {
		const key = createMediaKey(3);
		const bot = new FrameCrypto();
		bot.setKey('maren', key);
		const iv = crypto.getRandomValues(new Uint8Array(12));
		const head = new Uint8Array(frame.subarray(0, clear));
		const body = await crypto.subtle.encrypt(
			{ name: 'AES-GCM', iv, additionalData: head },
			await browserKey(key.bytes),
			new Uint8Array(frame.subarray(clear))
		);
		const sealed = Buffer.concat([head, new Uint8Array(body), iv, Buffer.from([12, 3])]);
		expect(bot.decrypt('maren', kind, sealed)).toEqual(frame);
		expect(bot.decrypt('teo', kind, sealed)).toBeNull();
	});

	it('drops what is not encrypted, or was with another key', () => {
		const [maren, bot] = [new FrameCrypto(), new FrameCrypto()];
		maren.setOwnKey(createMediaKey(0));
		bot.setKey('maren', createMediaKey(0));
		expect(bot.decrypt('maren', 'video', maren.encrypt('video', keyframe))).toBeNull();
		expect(bot.decrypt('maren', 'video', keyframe)).toBeNull();
		expect(bot.decrypt('maren', 'audio', Buffer.alloc(0))).toBeNull();
	});

	it('never uses a nonce twice, and needs a key', () => {
		const bot = new FrameCrypto();
		expect(() => bot.encrypt('audio', keyframe)).toThrow();
		bot.setOwnKey(createMediaKey(0));
		const nonces = Array.from({ length: 100 }, () =>
			bot.encrypt('audio', keyframe).subarray(-14, -2).toString('hex')
		);
		expect(new Set(nonces).size).toBe(100);
	});
});
