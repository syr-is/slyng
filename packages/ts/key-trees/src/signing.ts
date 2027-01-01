import { ed25519 } from '@noble/curves/ed25519.js';
import {
	canonicalize,
	decodeKey,
	decodeMultibase,
	encodeKey,
	encodeMultibase,
	fromBase64Url,
	hashOf,
	toBase64Url,
	utf8
} from './encoding.js';
import type { Action, ActionTarget, KeyProof, Signed } from './statements.js';

/** Something that holds a private key. The key itself can't be asked for. */
export interface Signer {
	/** The public half, as it is written in statements. */
	readonly key: string;
	sign(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array>;
}

/** 32 random bytes that a key is made from. */
export const newSeed = () => crypto.getRandomValues(new Uint8Array(32));

export function seedSigner(seed: Uint8Array): Signer {
	return {
		key: encodeKey(ed25519.getPublicKey(seed)),
		sign: async (bytes) => ed25519.sign(bytes, seed)
	};
}

const SEED_PREFIX = 'slyng_key_';
/** A private key as one word, to keep next to a bot's token. */
export const seedToText = (seed: Uint8Array) => SEED_PREFIX + toBase64Url(seed);
/** Null if it isn't one. */
export function seedFromText(text: string): Uint8Array | null {
	const rest = text.trim().startsWith(SEED_PREFIX) && text.trim().slice(SEED_PREFIX.length);
	if (!rest || !/^[A-Za-z0-9_-]{43}$/.test(rest)) return null;
	const seed = fromBase64Url(rest);
	return seed.length === 32 ? seed : null;
}

/** For a key that the browser or Node keeps, and may refuse to hand out. */
export async function webCryptoSigner(pair: CryptoKeyPair): Promise<Signer> {
	const publicKey = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
	return {
		key: encodeKey(publicKey),
		sign: async (bytes) =>
			new Uint8Array(await crypto.subtle.sign('Ed25519', pair.privateKey, bytes))
	};
}

const unsigned = (statement: object) => {
	const { signature: _, ...rest } = statement as { signature?: string };
	return rest;
};

/** Names a statement by what it says. The signature isn't part of it. */
export const idOf = (statement: object) => hashOf(canonicalize(unsigned(statement)));

export async function signStatement<T extends object>(
	statement: T,
	signer: Signer
): Promise<Signed<T>> {
	const signature = await signer.sign(utf8(canonicalize(unsigned(statement))));
	return { ...statement, signature: encodeMultibase(signature) };
}

/** Never throws: anything odd counts as not signed. */
export function isSignedBy(statement: Signed<object>, key: string): boolean {
	try {
		return ed25519.verify(
			decodeMultibase(statement.signature, 64),
			utf8(canonicalize(unsigned(statement))),
			decodeKey(key),
			// Strict, so that nobody can make a key that fits every signature.
			{ zip215: false }
		);
	} catch {
		return false;
	}
}

/** Shows the site that a bot has the private half of its new key. */
export const makeProof = (
	proof: Pick<KeyProof, 'bot' | 'site' | 'challenge'>,
	signer: Signer
): Promise<Signed<KeyProof>> =>
	signStatement({ type: 'syr.key-proof/0.1' as const, ...proof, key: signer.key }, signer);

/** Random text for `nonce` and `salt`. */
export const randomText = (bytes = 18) =>
	toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));

/** What an action does, without its salt. `kind` says which of several things. */
export type ActionBody = { kind: string } & Record<string, unknown>;

/** The hash in an action. Without the salt, a short text could be guessed from it. */
export const hashBody = (body: ActionBody, salt: string) => hashOf(canonicalize({ ...body, salt }));

/** An action on its way to the site. The salt is for the site, and for who may read the content. */
export interface SignedCall {
	action: Signed<Action>;
	salt: string | null;
}

export async function makeAction(
	input: {
		did: string;
		/** The ID of the grant that the signer's key has. */
		grant: string;
		site: string;
		action: string;
		target: ActionTarget;
		body: ActionBody | null;
	},
	signer: Signer,
	now = new Date()
): Promise<SignedCall> {
	const { body, ...rest } = input;
	const salt = body && randomText();
	const action: Action = {
		type: 'syr.action/0.1',
		...rest,
		key: signer.key,
		body_hash: body && salt ? hashBody(body, salt) : null,
		issued_at: now.toISOString(),
		nonce: randomText()
	};
	return { action: await signStatement(action, signer), salt };
}

export interface SentMessage {
	content?: string | null;
	attachments?: object[] | null;
	embeds?: object[] | null;
	components?: object[] | null;
	/** One ID or a list, which come to the same. */
	reply_to?: string | string[] | null;
	/** Instead of all the others, as it was sent. */
	encrypted?: object | null;
	/** The question and everything else that was asked for. */
	poll?: object | null;
}

/**
 * The body of sending or editing a message, from the request as it is sent. A
 * list that is empty or left out comes to the same. `edits` is the ID of the
 * action before it, or null if that one wasn't signed.
 */
export function messageBody(message: SentMessage, edit?: { edits: string | null }): ActionBody {
	const kind = edit ? 'edit' : 'send';
	if (message.encrypted) return { kind, encrypted: message.encrypted, ...edit };
	return {
		kind,
		content: message.content ?? '',
		attachments: message.attachments ?? [],
		embeds: message.embeds ?? [],
		components: message.components ?? [],
		reply_to: [message.reply_to ?? []].flat(),
		...(message.poll && { poll: message.poll }),
		...edit
	};
}

/** Also for messages: what is done to one, when there is nothing more to say about it. */
export type MessageChange = 'delete' | 'restore' | 'delete_forever' | 'pin' | 'unpin';

export type MemberChange =
	| 'kick'
	| 'ban'
	| 'unban'
	| 'timeout'
	| 'end_timeout'
	| 'mute'
	| 'unmute'
	| 'deafen'
	| 'undeafen'
	| 'purge';

/** The body of what a moderator does about a member. What was left out is null. */
export const memberBody = (
	kind: MemberChange,
	said: { reason?: string | null; seconds?: number | null; delete_seconds?: number | null } = {}
): ActionBody => ({
	kind,
	reason: said.reason || null,
	seconds: said.seconds ?? null,
	delete_seconds: said.delete_seconds ?? null
});
