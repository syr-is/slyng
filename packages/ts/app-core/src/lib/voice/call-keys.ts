/**
 * The cryptography behind encrypted calls, apart from LiveKit so it can be
 * tested alone.
 *
 * Everyone makes a key pair when they join, for that call only. Each person's
 * voice and video use a random key of their own, sent to everyone else sealed
 * so that only the two of them can open it.
 */

import {
	createSealingKeyPair,
	deriveSharedKey as derive,
	digits,
	open,
	seal,
	type SealingKeyPair
} from '../crypto/sealing';

const KEY_BYTES = 32;

export type CallKeyPair = SealingKeyPair;
export const createCallKeyPair = createSealingKeyPair;

/** A key for someone's voice and video. Later ones have a higher `epoch`. */
export interface MediaKey {
	epoch: number;
	bytes: Uint8Array<ArrayBuffer>;
}

export function createMediaKey(epoch: number): MediaKey {
	return { epoch, bytes: crypto.getRandomValues(new Uint8Array(KEY_BYTES)) };
}

export const deriveSharedKey = (mine: CallKeyPair, theirs: string) =>
	derive(mine, theirs, 'slyng call key v1');

/** Names the sender, so a sealed key can't be sent back as if it were ours. */
const context = (call: string, sender: string) => `${call}\n${sender}`;

export async function sealMediaKey(
	shared: CryptoKey,
	call: string,
	sender: string,
	key: MediaKey
): Promise<Uint8Array<ArrayBuffer>> {
	const plain = new Uint8Array(4 + KEY_BYTES);
	new DataView(plain.buffer).setUint32(0, key.epoch);
	plain.set(key.bytes, 4);
	return seal(shared, context(call, sender), plain);
}

/** Throws unless it was sealed by `sender`, in this call, for us. */
export async function openMediaKey(
	shared: CryptoKey,
	call: string,
	sender: string,
	message: Uint8Array
): Promise<MediaKey> {
	const plain = await open(shared, context(call, sender), message);
	if (plain.byteLength !== 4 + KEY_BYTES) throw new Error('Unexpected key length');
	return { epoch: new DataView(plain.buffer).getUint32(0), bytes: plain.slice(4) };
}

/**
 * Thirty digits that are the same for everyone only if they all see the same
 * people with the same keys. A server that slipped its own key in between two
 * people would leave them with different digits.
 */
export async function callCode(people: { did: string; publicKey: string }[]): Promise<string[]> {
	const lines = people.map((p) => `${p.did} ${p.publicKey}`).sort();
	return digits(['slyng call code v1', ...lines], 6);
}
