import { z } from 'zod';

/**
 * The devices of one account that may read its encrypted messages, as a chain
 * of signed entries. The first device signs itself in; after that an entry
 * counts only when signed by a device that is in at that point. Whoever keeps
 * the chain can hold back its end, but can't add to it or change it.
 *
 * Shared by the API, which refuses broken entries, and the apps, which trust
 * nothing they haven't checked themselves.
 */

/** 32 bytes, in base64url. */
const hash = z.string().regex(/^[\w-]{43}$/);
/** An uncompressed P-256 point, in base64url. */
const publicKey = z.string().regex(/^[\w-]{87}$/);

export const SignedSchema = z.object({
	/** JSON, kept as the exact text that was signed. */
	body: z.string().max(2000),
	signature: z.string().regex(/^[\w-]{86}$/)
});
export type Signed = z.infer<typeof SignedSchema>;

export const DeviceKeysSchema = z.object({ seal_key: publicKey, sign_key: publicKey });
export type DeviceKeys = z.infer<typeof DeviceKeysSchema>;

export const DeviceEntrySchema = z
	.object({
		did: z.string(),
		/** Hash of the entry before it. */
		prev: hash.nullable(),
		/** The device that signs. */
		by: hash,
		at: z.string(),
		add: DeviceKeysSchema.optional(),
		remove: hash.optional()
	})
	.refine((e) => !e.add !== !e.remove);
export type DeviceEntry = z.infer<typeof DeviceEntrySchema>;

export interface DeviceLog {
	did: string;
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

const LOG_LABEL = 'slyng device log v1';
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
export const deviceId = (keys: DeviceKeys) => hashOf(`${keys.seal_key}.${keys.sign_key}`);

export const entryHash = (entry: Signed) => hashOf(`${LOG_LABEL}\n${entry.body}`);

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

export const signEntry = async (key: CryptoKey, entry: DeviceEntry): Promise<Signed> => {
	const body = JSON.stringify(entry);
	return { body, signature: await signText(key, LOG_LABEL, body) };
};

/** Parses text that came from someone else, and never throws. */
export function parseSigned<T>(schema: z.ZodType<T>, { body }: Signed): T | null {
	try {
		return schema.safeParse(JSON.parse(body)).data ?? null;
	} catch {
		return null;
	}
}

/** As far as the entries are valid; null when not even the first one is. */
export async function readDeviceLog(did: string, entries: Signed[]): Promise<DeviceLog | null> {
	let log: DeviceLog | null = null;
	for (const signed of entries) {
		const entry = parseSigned(DeviceEntrySchema, signed);
		if (!entry || entry.did !== did || entry.prev !== (log?.head ?? null)) break;

		const added = entry.add ? await deviceId(entry.add) : null;
		const now: Set<string> = new Set(log?.trusted.get(log.head));
		const signer: DeviceKeys | undefined = log ? log.devices.get(entry.by) : entry.add;
		const allowed = log ? now.has(entry.by) : entry.by === added;
		if (!signer || !allowed) break;
		if (!(await verifyText(signer.sign_key, LOG_LABEL, signed.body, signed.signature))) break;

		if (entry.add && added) now.add(added);
		if (entry.remove) now.delete(entry.remove);
		if (!now.size) break;

		const head = await entryHash(signed);
		log ??= { did, root: head, head, entries: [], devices: new Map(), trusted: new Map() };
		log.head = head;
		log.entries.push(signed);
		if (entry.add && added) log.devices.set(added, entry.add);
		log.trusted.set(head, now);
	}
	return log;
}

/** The devices that are in now. */
export const trustedNow = (log: DeviceLog): ReadonlySet<string> =>
	log.trusted.get(log.head) ?? new Set();
