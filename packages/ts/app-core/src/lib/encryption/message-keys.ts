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
	parseSigned,
	signEntry,
	signText,
	toBase64Url,
	trustedNow,
	verifyText,
	type DeviceKeys,
	type DeviceLog,
	type Encrypted,
	type Epoch,
	type EpochCreate,
	type MessagePayload,
	type Signed
} from '@slyng/types';
import {
	createSealingKeyPair,
	deriveSharedKey,
	digits,
	open,
	seal,
	type SealingKeyPair
} from '@slyng/call-keys/sealing';

const MESSAGE_LABEL = 'slyng message v1';
const FILE_LABEL = 'slyng file v1';
const HANDOVER_LABEL = 'slyng handover v1';
const PURPOSE = 'slyng message key v1';
/** Messages are padded to a multiple of this, so their size says little. */
const PADDING = 256;
const utf8 = new TextEncoder();

/** One install of the app. The private keys can be used but not read out. */
export interface Device extends DeviceKeys {
	id: string;
	sealPrivate: CryptoKey;
	signPrivate: CryptoKey;
}

export async function createDevice(): Promise<Device> {
	const [sealing, signing] = await Promise.all([
		createSealingKeyPair(),
		crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
	]);
	const raw = await crypto.subtle.exportKey('raw', signing.publicKey);
	const keys = { seal_key: sealing.publicKey, sign_key: toBase64Url(new Uint8Array(raw)) };
	return {
		id: await deviceId(keys),
		...keys,
		sealPrivate: sealing.privateKey,
		signPrivate: signing.privateKey
	};
}

const sealingPair = (device: Device): SealingKeyPair => ({
	privateKey: device.sealPrivate,
	publicKey: device.seal_key
});

const sharedKey = (device: Device, theirs: string) =>
	deriveSharedKey(sealingPair(device), theirs, PURPOSE);

// ── Devices ──

/** Without a log, this device becomes the first. */
export function changeDevices(
	device: Device,
	did: string,
	log: DeviceLog | null,
	change: { add: DeviceKeys } | { remove: string }
): Promise<Signed> {
	return signEntry(device.signPrivate, {
		did,
		prev: log?.head ?? null,
		by: device.id,
		at: new Date().toISOString(),
		...('add' in change
			? { add: { seal_key: change.add.seal_key, sign_key: change.add.sign_key } }
			: { remove: change.remove })
	});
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
	const context = keyContext(channel, epoch, device.id, await deviceId(to));
	return toBase64Url(await seal(await sharedKey(device, to.seal_key), context, key));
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
	/** The devices each person had when it started. */
	writers: Map<string, ReadonlySet<string>>;
}

/** Null unless a device of one of these two people made it, for both of them. */
export async function readEpoch(
	signed: Signed,
	channel: string,
	logs: DeviceLog[]
): Promise<VerifiedEpoch | null> {
	const epoch = parseSigned(EpochSchema, signed);
	if (!epoch || epoch.channel !== channel) return null;
	const writers = new Map<string, ReadonlySet<string>>();
	let maker: DeviceKeys | undefined;
	for (const head of epoch.heads) {
		const log = logs.find((l) => l.trusted.has(head));
		const devices = log?.trusted.get(head);
		if (!log || !devices) return null;
		writers.set(log.did, devices);
		if (devices.has(epoch.by)) maker = log.devices.get(epoch.by);
	}
	if (writers.size !== 2 || !maker) return null;
	const genuine = await verifyText(maker.sign_key, EPOCH_LABEL, signed.body, signed.signature);
	return genuine ? { ...epoch, writers } : null;
}

export async function openEpochKey(
	device: Device,
	epoch: Epoch,
	sealed: string,
	by: DeviceKeys
): Promise<Uint8Array<ArrayBuffer>> {
	const context = keyContext(epoch.channel, epoch.epoch, await deviceId(by), device.id);
	const key = await open(await sharedKey(device, by.seal_key), context, fromBase64Url(sealed));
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
	const plain = utf8.encode(JSON.stringify(content));
	return toBase64Url(await seal(await sharedKey(device, to.seal_key), HANDOVER_LABEL, plain));
}

export async function openHandover(
	device: Device,
	by: DeviceKeys,
	sealed: string
): Promise<unknown> {
	const shared = await sharedKey(device, by.seal_key);
	const plain = await open(shared, HANDOVER_LABEL, fromBase64Url(sealed));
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

/** Throws unless `sender` wrote exactly this, in this conversation. */
export async function openMessage(
	epoch: VerifiedEpoch,
	key: CryptoKey,
	logs: DeviceLog[],
	sender: string,
	message: Encrypted
): Promise<MessagePayload> {
	const keys = logs.find((l) => l.did === sender && l.devices.has(message.device));
	const author = keys?.devices.get(message.device);
	if (
		!author ||
		message.epoch !== epoch.epoch ||
		!epoch.writers.get(sender)?.has(message.device)
	) {
		throw new Error('Not from a device of theirs');
	}
	const context = messageContext(epoch.channel, sender, message);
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

