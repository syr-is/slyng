import { z } from 'zod';
import {
	DeviceKeysSchema,
	SignedSchema,
	type CurrentKeys,
	type DeviceKeys,
	type Signed
} from './device-log';

/** Encrypted files are opened through the media proxy, which stops at 100 MB. */
export const MAX_ENCRYPTED_FILE = 100 * 1024 * 1024 - 1024;

const id = z.string().regex(/^[\w-]{43}$/);
const base64url = z.string().regex(/^[\w-]+$/);

/** What a device signs along with an epoch, so it counts as nothing else. */
export const EPOCH_LABEL = 'slyng epoch v1';

/** The key of a conversation from some point on. Signed by the device that made it. */
export const EpochSchema = z.object({
	channel: z.string(),
	epoch: z.number().int().min(1),
	/** Where both people's device logs stood: that decides who gets the key. */
	heads: z.tuple([id, id]),
	/** Hash of the key, so nobody can hand out another one under this name. */
	key: id,
	by: id
});
export type Epoch = z.infer<typeof EpochSchema>;

export const EncryptedSchema = z.object({
	/** Chosen by the sender and kept through edits. */
	id: z.uuid(),
	kind: z.enum(['message', 'edit']),
	epoch: z.number().int().min(1),
	/** The device that wrote and signed it. */
	device: id,
	data: base64url.max(60_000),
	signature: z.string().regex(/^[\w-]{86}$/)
});
export type Encrypted = z.infer<typeof EncryptedSchema>;

/** What is inside `data`. */
export const MessagePayloadSchema = z.object({
	text: z.string(),
	/** When it was first written, by the sender's clock. The server's date isn't signed. */
	at: z.iso.datetime(),
	reply_to: z.array(z.string()).max(5),
	attachments: z
		.array(
			z.object({
				url: z.string().regex(/^(https?:\/\/|\/)/),
				/** Opens the file. Absent on files shared before encryption was on. */
				key: z.string().optional(),
				filename: z.string(),
				mime_type: z.string(),
				size: z.number(),
				width: z.number().optional(),
				height: z.number().optional()
			})
		)
		.max(10)
});
export type MessagePayload = z.infer<typeof MessagePayloadSchema>;

const deviceName = z.string().trim().min(1).max(60);

export const DeviceRequestCreateSchema = DeviceKeysSchema.extend({ name: deviceName });
export type DeviceRequestCreate = z.infer<typeof DeviceRequestCreateSchema>;

/** Lets in what older apps send, so the API can tell them what's wrong instead of "invalid". */
const sealed = base64url.max(1531);
/** With the ML-KEM ciphertext in front, a sealed key is exactly this long. */
export const isSealedNow = (text: string) => text.length === 1531;

/** A conversation's key, sealed by one device for another. */
export const SealedKeySchema = z.object({
	channel_id: z.string().startsWith('channel:'),
	epoch: z.number().int().min(1),
	sealed
});
export type SealedKey = z.infer<typeof SealedKeySchema>;

const PassedKeysSchema = z.object({
	keys: z.array(SealedKeySchema),
	/** How many keys the sealing device had, so none gets lost to bad timing. */
	held: z.number().int()
});
export type PassedKeys = z.infer<typeof PassedKeysSchema>;

export const DeviceStartSchema = z.object({
	entry: SignedSchema,
	name: deviceName,
	/** Leave the earlier devices behind, and with them what they could read. */
	reset: z.boolean(),
	/** With an entry that follows an older log: what that device could read, sealed again. */
	passed: PassedKeysSchema.optional()
});
export type DeviceStart = z.infer<typeof DeviceStartSchema>;

export const DeviceApproveSchema = PassedKeysSchema.extend({
	entry: SignedSchema,
	/** Whom the approving device trusts, sealed for the new one. */
	handover: base64url
});
export type DeviceApprove = z.infer<typeof DeviceApproveSchema>;

export const DeviceRemoveSchema = z.object({ entry: SignedSchema });

export const EpochCreateSchema = SignedSchema.extend({
	keys: z.array(z.object({ device: id, sealed })).max(200)
});
export type EpochCreate = z.infer<typeof EpochCreateSchema>;

export const MessageEditSchema = z
	.object({
		content: z.string().optional(),
		encrypted: EncryptedSchema.optional()
	})
	.refine((edit) => (edit.content === undefined) !== !edit.encrypted, 'Send one of the two');
export type MessageEdit = z.infer<typeof MessageEditSchema>;

export interface DeviceRequest extends CurrentKeys {
	name: string;
	id: string;
	created_at: string;
}

/** Your own devices. */
export interface DevicesView {
	/** Your ID before it changed, if it did. */
	former: string | null;
	/** One log per start, oldest first. */
	logs: Signed[][];
	/** Names are for you only, so they are not part of the signed log. */
	names: Record<string, { name: string; added_at: string }>;
	requests: DeviceRequest[];
	/** You are in an encrypted conversation, so starting over loses history. */
	in_use: boolean;
	/** For the asking device, once approved. */
	handover: { by: string; sealed: string } | null;
}

/** A conversation key as one of your devices holds it, with all it takes to pass it on. */
export interface HeldKey {
	channel_id: string;
	epoch: Signed | null;
	/** The device that sealed it. Null when its account is gone. */
	by: DeviceKeys | null;
	sealed: string;
}

/** Someone's device logs as the server has them. Nothing here is verified. */
export interface ServedPerson {
	did: string;
	/** Their ID before it changed, if it did. */
	former: string | null;
	logs: Signed[][];
}

/** What a device needs to read one conversation. */
export interface ConversationEncryption {
	encrypted: boolean;
	people: ServedPerson[];
	epochs: Signed[];
	/** Only those sealed for the asking device. */
	keys: { epoch: number; by: string; sealed: string }[];
}
