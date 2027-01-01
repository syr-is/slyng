import { z } from 'zod';

/**
 * The devices of one account that may read its encrypted messages, as a chain
 * of signed entries. The first device signs itself in; after that an entry
 * counts only when signed by a device that is in at that point. Whoever keeps
 * the chain can hold back its end, but can't add to it or change it.
 *
 * Shared by the API, which refuses broken entries, and the apps, which trust
 * nothing they haven't checked themselves.
 *
 * Since version 2, a device also has a key that a quantum computer can't
 * break. A log is of one version from start to end. A new one can say which it
 * takes over from, for the move to version 2 and for an account that got a new
 * ID: see `continues`.
 */

/** 32 bytes, in base64url. */
const hash = z.string().regex(/^[\w-]{43}$/);
/** An uncompressed P-256 point, in base64url. */
const publicKey = z.string().regex(/^[\w-]{87}$/);
/** An ML-KEM-768 public key, in base64url. */
const kemKey = z.string().regex(/^[\w-]{1579}$/);
const signature = z.string().regex(/^[\w-]{86}$/);

export const SignedSchema = z.object({
	/** JSON, kept as the exact text that was signed. */
	body: z.string().max(4000),
	signature,
	/** Under the first entry of a log that `follows` another: by the device named there. */
	follows_signature: signature.optional()
});
export type Signed = z.infer<typeof SignedSchema>;

export const DeviceKeysSchema = z.object({
	seal_key: publicKey,
	sign_key: publicKey,
	/** Missing on devices from before version 2. */
	kem_key: kemKey.optional()
});
export type DeviceKeys = z.infer<typeof DeviceKeysSchema>;
/** Keys that something new may be sealed for. */
export type CurrentKeys = DeviceKeys & { kem_key: string };
export const isCurrent = <T extends DeviceKeys>(keys: T): keys is T & CurrentKeys => !!keys.kem_key;

/** The older log that a new one takes over from. */
const FollowsSchema = z.object({ did: z.string(), root: hash, head: hash, by: hash });

export const DeviceEntrySchema = z
	.object({
		did: z.string(),
		/** Hash of the entry before it. */
		prev: hash.nullable(),
		/** The device that signs. */
		by: hash,
		at: z.string(),
		add: DeviceKeysSchema.optional(),
		remove: hash.optional(),
		follows: FollowsSchema.optional()
	})
	.refine((e) => !e.add !== !e.remove);
export type DeviceEntry = z.infer<typeof DeviceEntrySchema>;

export interface DeviceLog {
	/** The ID its account had then. */
	did: string;
	version: 1 | 2;
	/** Hash of the first entry: stands for the account until a reset. */
	root: string;
	/** Hash of the last one. */
	head: string;
	entries: Signed[];
	/** Every device there ever was, by id. */
	devices: Map<string, DeviceKeys>;
	/** Which devices were in after each entry, by its hash. */
	trusted: Map<string, ReadonlySet<string>>;
}

const LOG_LABEL = { 1: 'slyng device log v1', 2: 'slyng device log v2' } as const;
const versionOf = (keys: DeviceKeys) => (isCurrent(keys) ? 2 : 1);
const SIGNING = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const utf8 = new TextEncoder();

export function toBase64Url(bytes: Uint8Array): string {
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
	const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
	return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

export async function hashOf(data: string | Uint8Array<ArrayBuffer>): Promise<string> {
	const bytes = typeof data === 'string' ? utf8.encode(data) : data;
	return toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

/** A device goes by the hash of its keys, so nobody can swap them. */
export const deviceId = ({ seal_key, sign_key, kem_key }: DeviceKeys) =>
	hashOf([seal_key, sign_key, ...(kem_key ? [kem_key] : [])].join('.'));

/** The label keeps a signature from being passed off as one of another kind. */
export async function signText(key: CryptoKey, label: string, text: string): Promise<string> {
	const data = utf8.encode(`${label}\n${text}`);
	const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, data);
	return toBase64Url(new Uint8Array(signature));
}

export async function verifyText(
	signKey: string,
	label: string,
	text: string,
	signature: string
): Promise<boolean> {
	try {
		const key = await crypto.subtle.importKey('raw', fromBase64Url(signKey), SIGNING, false, [
			'verify'
		]);
		return await crypto.subtle.verify(
			{ name: 'ECDSA', hash: 'SHA-256' },
			key,
			fromBase64Url(signature),
			utf8.encode(`${label}\n${text}`)
		);
	} catch {
		return false;
	}
}

/** `former` signs too, when the entry `follows` a log which that key is in. */
export async function signEntry(
	key: CryptoKey,
	entry: DeviceEntry,
	former?: CryptoKey
): Promise<Signed> {
	const body = JSON.stringify(entry);
	const signature = await signText(key, LOG_LABEL[2], body);
	if (!former) return { body, signature };
	return { body, signature, follows_signature: await signText(former, LOG_LABEL[2], body) };
}

/** Parses text that came from someone else, and never throws. */
export function parseSigned<T>(schema: z.ZodType<T>, { body }: Signed): T | null {
	try {
		return schema.safeParse(JSON.parse(body)).data ?? null;
	} catch {
		return null;
	}
}

/**
 * As far as the entries are valid; null when not even the first one is. Belongs
 * to one of `dids`: an account can have logs from before its ID changed.
 */
export async function readDeviceLog(
	dids: readonly string[],
	entries: Signed[]
): Promise<DeviceLog | null> {
	let log = null as DeviceLog | null;
	for (const signed of entries) {
		const entry = parseSigned(DeviceEntrySchema, signed);
		if (!entry || entry.prev !== (log?.head ?? null)) break;
		if (log ? entry.did !== log.did : !dids.includes(entry.did)) break;
		if (log && entry.follows) break;

		const version: 1 | 2 = log?.version ?? (entry.add ? versionOf(entry.add) : 1);
		if (entry.add && versionOf(entry.add) !== version) break;
		const added = entry.add ? await deviceId(entry.add) : null;
		const now: Set<string> = new Set(log?.trusted.get(log.head));
		const signer: DeviceKeys | undefined = log ? log.devices.get(entry.by) : entry.add;
		const allowed = log ? now.has(entry.by) : entry.by === added;
		if (!signer || !allowed) break;
		const label = LOG_LABEL[version];
		if (!(await verifyText(signer.sign_key, label, signed.body, signed.signature))) break;

		if (entry.add && added) now.add(added);
		if (entry.remove) now.delete(entry.remove);
		if (!now.size) break;

		const head = await hashOf(`${label}\n${signed.body}`);
		log ??= {
			did: entry.did,
			version,
			root: head,
			head,
			entries: [],
			devices: new Map(),
			trusted: new Map()
		};
		log.head = head;
		log.entries.push(signed);
		if (entry.add && added) log.devices.set(added, entry.add);
		log.trusted.set(head, now);
	}
	return log;
}

/**
 * Whether `next` takes over from exactly `known`: a device that is in `known`
 * now has signed that. Then it is the same person, whatever a server says or
 * doesn't say about their ID. Nothing goes back to an older version.
 */
export async function continues(next: DeviceLog, known: DeviceLog): Promise<boolean> {
	const [first] = next.entries;
	const follows = parseSigned(DeviceEntrySchema, first)?.follows;
	if (!follows || !first.follows_signature || next.version !== 2) return false;
	const { did, root, head, by } = follows;
	if (did !== known.did || root !== known.root || head !== known.head) return false;
	const signer = trustedNow(known).has(by) && known.devices.get(by);
	if (!signer) return false;
	return verifyText(signer.sign_key, LOG_LABEL[2], first.body, first.follows_signature);
}

/** The devices that are in now. */
export const trustedNow = (log: DeviceLog): ReadonlySet<string> =>
	log.trusted.get(log.head) ?? new Set();
