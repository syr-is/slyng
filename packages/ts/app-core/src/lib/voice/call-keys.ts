/**
 * The cryptography behind encrypted calls, apart from LiveKit so it can be
 * tested alone.
 *
 * Everyone makes a key pair when they join, for that call only. Each person's
 * voice and video use a random key of their own, sent to everyone else sealed
 * so that only the two of them can open it.
 */

const CURVE = { name: 'ECDH', namedCurve: 'P-256' } as const;
const NONCE_BYTES = 12;
const KEY_BYTES = 32;
const utf8 = new TextEncoder();

export interface CallKeyPair {
	privateKey: CryptoKey;
	/** What other people in the call need to seal something for you. */
	publicKey: string;
}

/** A key for someone's voice and video. Later ones have a higher `epoch`. */
export interface MediaKey {
	epoch: number;
	bytes: Uint8Array<ArrayBuffer>;
}

function toBase64Url(bytes: Uint8Array): string {
	return btoa(String.fromCharCode(...bytes))
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
	const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
	return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

export async function createCallKeyPair(): Promise<CallKeyPair> {
	const pair = await crypto.subtle.generateKey(CURVE, false, ['deriveBits']);
	const raw = await crypto.subtle.exportKey('raw', pair.publicKey);
	return { privateKey: pair.privateKey, publicKey: toBase64Url(new Uint8Array(raw)) };
}

export function createMediaKey(epoch: number): MediaKey {
	return { epoch, bytes: crypto.getRandomValues(new Uint8Array(KEY_BYTES)) };
}

/** The key two people share. Both get the same one, and nobody else can. */
export async function deriveSharedKey(mine: CallKeyPair, theirs: string): Promise<CryptoKey> {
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
			info: utf8.encode(`slyng call key v1\n${[mine.publicKey, theirs].sort().join('\n')}`)
		},
		material,
		{ name: 'AES-GCM', length: 256 },
		false,
		['encrypt', 'decrypt']
	);
}

/** Names the sender, so a sealed key can't be sent back as if it were ours. */
const context = (call: string, sender: string) => utf8.encode(`${call}\n${sender}`);

export async function sealMediaKey(
	shared: CryptoKey,
	call: string,
	sender: string,
	key: MediaKey
): Promise<Uint8Array<ArrayBuffer>> {
	const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
	const plain = new Uint8Array(4 + KEY_BYTES);
	new DataView(plain.buffer).setUint32(0, key.epoch);
	plain.set(key.bytes, 4);
	const sealed = await crypto.subtle.encrypt(
		{ name: 'AES-GCM', iv: nonce, additionalData: context(call, sender) },
		shared,
		plain
	);
	const out = new Uint8Array(NONCE_BYTES + sealed.byteLength);
	out.set(nonce);
	out.set(new Uint8Array(sealed), NONCE_BYTES);
	return out;
}

/** Throws unless it was sealed by `sender`, in this call, for us. */
export async function openMediaKey(
	shared: CryptoKey,
	call: string,
	sender: string,
	message: Uint8Array
): Promise<MediaKey> {
	const plain = await crypto.subtle.decrypt(
		{
			name: 'AES-GCM',
			iv: message.slice(0, NONCE_BYTES),
			additionalData: context(call, sender)
		},
		shared,
		message.slice(NONCE_BYTES)
	);
	if (plain.byteLength !== 4 + KEY_BYTES) throw new Error('Unexpected key length');
	return { epoch: new DataView(plain).getUint32(0), bytes: new Uint8Array(plain.slice(4)) };
}

/**
 * Thirty digits that are the same for everyone only if they all see the same
 * people with the same keys. A server that slipped its own key in between two
 * people would leave them with different digits.
 */
export async function callCode(people: { did: string; publicKey: string }[]): Promise<string[]> {
	const lines = people.map((p) => `${p.did} ${p.publicKey}`).sort();
	const digest = await crypto.subtle.digest(
		'SHA-512',
		utf8.encode(['slyng call code v1', ...lines].join('\n'))
	);
	const bytes = new Uint8Array(digest);
	return Array.from({ length: 6 }, (_, group) => {
		const value = bytes
			.slice(group * 5, group * 5 + 5)
			.reduce((total, byte) => total * 256 + byte, 0);
		return String(value % 100_000).padStart(5, '0');
	});
}
