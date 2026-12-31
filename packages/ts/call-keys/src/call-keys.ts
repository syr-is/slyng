/**
 * The cryptography behind encrypted calls, apart from LiveKit so it can be
 * tested alone.
 *
 * Everyone makes a key pair when they join, for that call only. Each person's
 * voice and video use a random key of their own, sent to everyone else sealed
 * so that only the two of them can open it.
 */

import {
	createKemKeyPair,
	createSealingKeyPair,
	digits,
	hashOf,
	openFrom,
	sealTo,
	type KemKeyPair,
	type SealingKeyPair
} from './sealing';

const KEY_BYTES = 32;
const PURPOSE = 'slyng call key v2';

export interface CallKeyPair extends SealingKeyPair {
	kem: KemKeyPair;
	/**
	 * Hash of the ML-KEM public key. The server puts it in front of everyone,
	 * and the key itself follows in the call, being too long to go along.
	 */
	pqKeyHash: string;
}

/** What it takes to seal something for someone in the call. */
export interface CallReceiver {
	publicKey: string;
	kemKey: Uint8Array<ArrayBuffer>;
}

export async function createCallKeyPair(): Promise<CallKeyPair> {
	const kem = createKemKeyPair();
	return { ...(await createSealingKeyPair()), kem, pqKeyHash: await hashOf(kem.publicKey) };
}

/** A key for someone's voice and video. Later ones have a higher `epoch`. */
export interface MediaKey {
	epoch: number;
	bytes: Uint8Array<ArrayBuffer>;
}

export function createMediaKey(epoch: number): MediaKey {
	return { epoch, bytes: crypto.getRandomValues(new Uint8Array(KEY_BYTES)) };
}

/** Names the sender, so a sealed key can't be sent back as if it were ours. */
const context = (call: string, sender: string) => `${call}\n${sender}`;

export async function sealMediaKey(
	mine: SealingKeyPair,
	theirs: CallReceiver,
	call: string,
	sender: string,
	key: MediaKey
): Promise<Uint8Array<ArrayBuffer>> {
	const plain = new Uint8Array(4 + KEY_BYTES);
	new DataView(plain.buffer).setUint32(0, key.epoch);
	plain.set(key.bytes, 4);
	return sealTo(mine, theirs, PURPOSE, context(call, sender), plain);
}

/** Throws unless it was sealed by `sender`, in this call, for us. */
export async function openMediaKey(
	mine: CallKeyPair,
	theirs: string,
	call: string,
	sender: string,
	message: Uint8Array
): Promise<MediaKey> {
	const plain = await openFrom(mine, theirs, PURPOSE, context(call, sender), message);
	if (plain.byteLength !== 4 + KEY_BYTES) throw new Error('Unexpected key length');
	return { epoch: new DataView(plain.buffer).getUint32(0), bytes: plain.slice(4) };
}

export interface PublicKeys {
	did: string;
	publicKey: string;
	pqKeyHash: string;
}

/**
 * Thirty digits that are the same for everyone only if they all see the same
 * people with the same keys. A server that slipped its own key in between two
 * people would leave them with different digits.
 */
export async function callCode(people: PublicKeys[]): Promise<string[]> {
	const lines = people.map((p) => `${p.did} ${p.publicKey} ${p.pqKeyHash}`).sort();
	return digits(['slyng call code v2', ...lines], 6);
}
