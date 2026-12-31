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

	const START = [0, 0, 0, 1];
	/** What is in front of the slice stays readable, and two bytes of it. */
	const clearPart = [...START, 0x67, 0x42, 0xc0, ...START, 0x68, 0xce, ...START, 0x65, 0x88];
	const h264 = (slice: number[]) => Buffer.from([...clearPart, ...slice]);

	/** The codes that stand for something in H.264 are taken out before decrypting. */
	const unescape = (data: Uint8Array) =>
		Buffer.from(data).toString('hex').match(/../g)!.join(' ').replaceAll('00 00 03', '00 00');

	it('writes H.264 the way a browser reads it, and with nothing that looks like a start', async () => {
		const key = createMediaKey(0);
		const bot = new FrameCrypto();
		bot.setOwnKey(key);
		const browser = await browserKey(key.bytes);
		// Enough for some that need escaping, in what is random and in the nonce.
		const frame = h264(Array.from({ length: 5000 }, (_, i) => (i % 250) + 4));
		let escaped = 0;
		for (let i = 0; i < 300; i++) {
			const sealed = bot.encrypt('video', frame, 'h264');
			const clear = clearPart.length;
			expect(sealed.subarray(0, clear)).toEqual(Buffer.from(clearPart));
			const hidden = sealed.subarray(clear);
			// Browsers refuse the keyframe if this bit isn't set.
			expect(hidden[0] & 0x80).toBe(0x80);
			expect(hidden.indexOf(Buffer.from([0, 0, 1]))).toBe(-1);
			expect(hidden.indexOf(Buffer.from([0, 0, 0]))).toBe(-1);
			const whole = Buffer.from(unescape(hidden).replaceAll(' ', ''), 'hex');
			if (hidden.length - whole.length > 2) escaped++;
			const plain = await crypto.subtle.decrypt(
				{
					name: 'AES-GCM',
					iv: new Uint8Array(whole.subarray(-14, -2)),
					additionalData: new Uint8Array(clearPart)
				},
				browser,
				new Uint8Array(whole.subarray(0, -14))
			);
			expect(Buffer.from(plain).equals(frame.subarray(clear))).toBe(true);
		}
		expect(escaped).toBeGreaterThan(0);
	});

	it('escapes whatever stands for something in H.264', () => {
		const bot = new FrameCrypto();
		bot.setOwnKey(createMediaKey(0));
		const frame = Buffer.from([...START, 0x41, 0x9a, 1, 2, 3]);
		// The nonce ends with this number, after a lot of zeros. At 768 comes a 3.
		for (let count = 0; count < 1100; count++) {
			const hidden = bot.encrypt('video', frame, 'h264').subarray(6);
			const whole = Buffer.from(unescape(hidden).replaceAll(' ', ''), 'hex');
			expect(whole).toHaveLength(3 + 16 + 12 + 2);
			expect(whole.readUIntBE(whole.length - 8, 6)).toBe(count);
		}
	});

	it('hides all of a VP9 frame', async () => {
		const key = createMediaKey(0);
		const bot = new FrameCrypto();
		bot.setOwnKey(key);
		const sealed = new Uint8Array(bot.encrypt('video', keyframe, 'vp9'));
		const plain = await crypto.subtle.decrypt(
			{ name: 'AES-GCM', iv: sealed.slice(-14, -2), additionalData: new Uint8Array() },
			await browserKey(key.bytes),
			sealed.slice(0, -14)
		);
		expect(Buffer.from(plain)).toEqual(keyframe);
	});
});
