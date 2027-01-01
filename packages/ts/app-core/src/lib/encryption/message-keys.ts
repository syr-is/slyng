/**
 * The cryptography behind encrypted direct messages, apart from storage and
 * the network so it can be tested alone.
 *
 * A conversation has one random key at a time, an epoch. The device that makes
 * it signs it and seals it for every device of both people. It lasts until one
 * of them adds or removes a device. Each message is encrypted with that key and
 * signed by the device that wrote it: both people hold the key, so only the
 * signature tells who of them it came from.
 */

import {
	EPOCH_LABEL,
	EpochSchema,
	MessagePayloadSchema,
	deviceId,
	fromBase64Url,
	hashOf,
	isCurrent,
	parseSigned,
	signEntry,
	signText,
	toBase64Url,
	trustedNow,
	verifyText,
	type CurrentKeys,
	type DeviceKeys,
	type DeviceLog,
	type Encrypted,
	type Epoch,
	type EpochCreate,
	type MessagePayload,
	type Signed
} from '@slyng/types';
import {
	createKemKeyPair,
	createSealingKeyPair,
	deriveOldSharedKey,
	digits,
	open,
	openFrom,
	seal,
	sealTo,
	type SealingKeyPair
} from '@slyng/call-keys/sealing';

const MESSAGE_LABEL = 'slyng message v1';
const FILE_LABEL = 'slyng file v1';
const HANDOVER_LABEL = 'slyng handover v1';
const PURPOSE = 'slyng message key v2';
/** How keys were sealed for devices from before ML-KEM. */
const OLD_PURPOSE = 'slyng message key v1';
const KEM_LABEL = 'slyng kem key v1';
/** Messages are padded to a multiple of this, so their size says little. */
const PADDING = 256;
const utf8 = new TextEncoder();

/** One install of the app. The private keys can be used but not read out. */
export interface Device extends DeviceKeys {
	id: string;
	sealPrivate: CryptoKey;
	signPrivate: CryptoKey;
	/**
	 * Browsers can't keep an ML-KEM key that way yet, so it is encrypted with
	 * one that they can. Missing on devices from before version 2.
	 */
	kemPrivate?: { lock: CryptoKey; sealed: Uint8Array<ArrayBuffer> };
	/** What an older device turns into. Kept before the server is told, so it can't get lost. */
	next?: CurrentDevice;
}

export type CurrentDevice = Device & CurrentKeys;

export async function createDevice(): Promise<CurrentDevice> {
	const [sealing, signing, lock] = await Promise.all([
		createSealingKeyPair(),
		crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']),
		crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
	]);
	const kem = createKemKeyPair();
	const raw = await crypto.subtle.exportKey('raw', signing.publicKey);
	const keys = {
		seal_key: sealing.publicKey,
		sign_key: toBase64Url(new Uint8Array(raw)),
		kem_key: toBase64Url(kem.publicKey)
	};
	return {
		id: await deviceId(keys),
		...keys,
		sealPrivate: sealing.privateKey,
		signPrivate: signing.privateKey,
		kemPrivate: { lock, sealed: await seal(lock, KEM_LABEL, kem.secretKey) }
	};
}

const sealingPair = (device: Device): SealingKeyPair => ({
	privateKey: device.sealPrivate,
	publicKey: device.seal_key
});

/** Always with both kinds of keys, as `to` has to have both. */
async function sealFor(
	device: Device,
	to: DeviceKeys,
	context: string,
	plain: Uint8Array<ArrayBuffer>
): Promise<string> {
	if (!isCurrent(to)) throw new Error('This device has to update Slyng first');
	const keys = { publicKey: to.seal_key, kemKey: fromBase64Url(to.kem_key) };
	return toBase64Url(await sealTo(sealingPair(device), keys, PURPOSE, context, plain));
}

/** A device with both kinds of keys only opens what was sealed with both. */
async function openBy(
	device: Device,
	by: DeviceKeys,
	context: string,
	sealed: string
): Promise<Uint8Array<ArrayBuffer>> {
	const mine = sealingPair(device);
	const message = fromBase64Url(sealed);
	const { kem_key, kemPrivate } = device;
	if (!kem_key || !kemPrivate) {
		return open(await deriveOldSharedKey(mine, by.seal_key, OLD_PURPOSE), context, message);
	}
	const secretKey = await open(kemPrivate.lock, KEM_LABEL, kemPrivate.sealed);
	const kem = { secretKey, publicKey: fromBase64Url(kem_key) };
	return openFrom({ ...mine, kem }, by.seal_key, PURPOSE, context, message);
}

// ── Devices ──

const publicKeys = ({ seal_key, sign_key, kem_key }: CurrentKeys) => ({
	seal_key,
	sign_key,
	kem_key
});

/** Without a log, this device becomes the first. */
export function changeDevices(
	device: Device,
	did: string,
	log: DeviceLog | null,
	change: { add: CurrentKeys } | { remove: string }
): Promise<Signed> {
	return signEntry(device.signPrivate, {
		did,
		prev: log?.head ?? null,
		by: device.id,
		at: new Date().toISOString(),
		...('add' in change ? { add: publicKeys(change.add) } : { remove: change.remove })
	});
}

/** Starts a new log that takes over from `log`, which `old` is in. Both can be the same device. */
export function takeOver(
	old: Device,
	device: CurrentDevice,
	did: string,
	log: DeviceLog
): Promise<Signed> {
	return signEntry(
		device.signPrivate,
		{
			did,
			prev: null,
			by: device.id,
			at: new Date().toISOString(),
			add: publicKeys(device),
			follows: { did: log.did, root: log.root, head: log.head, by: old.id }
		},
		old.signPrivate
	);
}

/**
 * Shown on a new device and on the one approving it. It covers the account as
 * the new device sees it too, so a made-up account gives a different code.
 * Twenty digits, because a server could otherwise try keys until one matched.
 */
export const approvalCode = (root: string, device: string) =>
	digits(['slyng approval code v1', root, device], 4);

/** The same for both people only if they see each other's real first devices. */
export const conversationCode = (people: { did: string; root: string }[]) =>
	digits(['slyng conversation code v1', ...people.map((p) => `${p.did} ${p.root}`).sort()], 6);

// ── Conversation keys ──

const keyContext = (channel: string, epoch: number, from: string, to: string) =>
	JSON.stringify([channel, epoch, from, to]);

async function sealKey(
	device: Device,
	to: DeviceKeys,
	channel: string,
	epoch: number,
	key: Uint8Array<ArrayBuffer>
): Promise<string> {
	return sealFor(device, to, keyContext(channel, epoch, device.id, await deviceId(to)), key);
}

export async function createEpoch(
	device: Device,
	channel: string,
	epoch: number,
	people: [DeviceLog, DeviceLog]
): Promise<EpochCreate> {
	const key = crypto.getRandomValues(new Uint8Array(32));
	const statement: Epoch = {
		channel,
		epoch,
		heads: [people[0].head, people[1].head],
		key: await hashOf(key),
		by: device.id
	};
	const body = JSON.stringify(statement);
	const to = people.flatMap((log) => [...trustedNow(log)].map((id) => ({ id, log })));
	return {
		body,
		signature: await signText(device.signPrivate, EPOCH_LABEL, body),
		keys: await Promise.all(
			to.map(async ({ id, log }) => ({
				device: id,
				sealed: await sealKey(device, log.devices.get(id) as DeviceKeys, channel, epoch, key)
			}))
		)
	};
}

export interface VerifiedEpoch extends Epoch {
	/** Nothing goes back to 1 once there was a 2. */
	version: 1 | 2;
}

/** Where someone's logs stood when an epoch started. */
function logAt(logs: DeviceLog[], { heads }: Epoch) {
	for (const log of logs) {
		const devices = heads.map((head) => log.trusted.get(head)).find((d) => !!d);
		if (devices) return { log, devices };
	}
	return null;
}

/**
 * Null unless a device of one of these two people made it, for both of them.
 * Each person comes with all of their logs.
 */
export async function readEpoch(
	signed: Signed,
	channel: string,
	people: [DeviceLog[], DeviceLog[]]
): Promise<VerifiedEpoch | null> {
	const epoch = parseSigned(EpochSchema, signed);
	if (!epoch || epoch.channel !== channel) return null;
	const [one, other] = people.map((logs) => logAt(logs, epoch));
	if (!one || !other || epoch.heads[0] === epoch.heads[1]) return null;
	const maker = [one, other].find(({ devices }) => devices.has(epoch.by));
	const keys = maker?.log.devices.get(epoch.by);
	if (!keys) return null;
	const genuine = await verifyText(keys.sign_key, EPOCH_LABEL, signed.body, signed.signature);
	const version = one.log.version === 2 && other.log.version === 2 ? 2 : 1;
	return genuine ? { ...epoch, version } : null;
}

export async function openEpochKey(
	device: Device,
	epoch: Epoch,
	sealed: string,
	by: DeviceKeys
): Promise<Uint8Array<ArrayBuffer>> {
	const context = keyContext(epoch.channel, epoch.epoch, await deviceId(by), device.id);
	const key = await openBy(device, by, context, sealed);
	if ((await hashOf(key)) !== epoch.key) throw new Error('This is not the key it claims to be');
	return key;
}

/** Pass a key on to another device of your own. */
export const passKeyOn = (
	device: Device,
	to: DeviceKeys,
	epoch: Epoch,
	key: Uint8Array<ArrayBuffer>
) => sealKey(device, to, epoch.channel, epoch.epoch, key);

export const importKey = (key: Uint8Array<ArrayBuffer>) =>
	crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt', 'decrypt']);

// ── What a new device is told about other people ──

export async function sealHandover(
	device: Device,
	to: DeviceKeys,
	content: unknown
): Promise<string> {
	return sealFor(device, to, HANDOVER_LABEL, utf8.encode(JSON.stringify(content)));
}

export async function openHandover(
	device: Device,
	by: DeviceKeys,
	sealed: string
): Promise<unknown> {
	const plain = await openBy(device, by, HANDOVER_LABEL, sealed);
	return JSON.parse(new TextDecoder().decode(plain));
}

// ── Messages ──

type Envelope = Pick<Encrypted, 'id' | 'kind' | 'epoch' | 'device'>;

const messageContext = (channel: string, sender: string, m: Envelope) =>
	JSON.stringify([MESSAGE_LABEL, channel, sender, m.device, m.epoch, m.id, m.kind]);

export async function sealMessage(
	device: Device,
	epoch: Epoch,
	key: CryptoKey,
	sender: string,
	about: Pick<Encrypted, 'id' | 'kind'>,
	payload: MessagePayload
): Promise<Encrypted> {
	const envelope = { ...about, epoch: epoch.epoch, device: device.id };
	const context = messageContext(epoch.channel, sender, envelope);
	const text = utf8.encode(JSON.stringify(payload));
	const plain = new Uint8Array(Math.ceil(text.length / PADDING) * PADDING).fill(32);
	plain.set(text);
	const data = toBase64Url(await seal(key, context, plain));
	const signature = await signText(device.signPrivate, MESSAGE_LABEL, `${context}\n${data}`);
	return { ...envelope, data, signature };
}

/**
 * Throws unless the sender, whose logs these are, wrote exactly this, in this
 * conversation. It was sealed under the ID they had then, which their log
 * from that time knows.
 */
export async function openMessage(
	epoch: VerifiedEpoch,
	key: CryptoKey,
	sender: DeviceLog[],
	message: Encrypted
): Promise<MessagePayload> {
	const then = logAt(sender, epoch);
	const author = then?.devices.has(message.device) && then.log.devices.get(message.device);
	if (!then || !author || message.epoch !== epoch.epoch) {
		throw new Error('Not from a device of theirs');
	}
	const context = messageContext(epoch.channel, then.log.did, message);
	const signed = `${context}\n${message.data}`;
	if (!(await verifyText(author.sign_key, MESSAGE_LABEL, signed, message.signature))) {
		throw new Error('The signature is wrong');
	}
	const plain = await open(key, context, fromBase64Url(message.data));
	return MessagePayloadSchema.parse(JSON.parse(new TextDecoder().decode(plain)));
}

// ── Files ──

/** Each file has a key of its own, which travels inside the message. */
export async function sealFile(file: Blob): Promise<{ blob: Blob; key: string }> {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	const plain = new Uint8Array(await file.arrayBuffer());
	const sealed = await seal(await importKey(bytes), FILE_LABEL, plain);
	return { blob: new Blob([sealed]), key: toBase64Url(bytes) };
}

export async function openFile(
	sealed: ArrayBuffer,
	key: string
): Promise<Uint8Array<ArrayBuffer>> {
	return open(await importKey(fromBase64Url(key)), FILE_LABEL, new Uint8Array(sealed));
}

