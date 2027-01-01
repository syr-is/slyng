/**
 * End-to-end encryption of direct messages: whether a conversation has it, who
 * can read it, and opening and sealing what is said in it.
 */

import {
	EncryptedSchema,
	WsOp,
	type ConversationEncryption,
	type DeviceKeys,
	type DeviceLog,
	type Encrypted,
	type IdentityChanged,
	type MessagePayload
} from '@slyng/types';
import type { Message } from '@slyng/client';
import { SvelteMap } from 'svelte/reactivity';
import { api } from '../api';
import { messageBody } from '@slyng/key-trees';
import { RequestError, idpJson } from '../idp-fetch';
import { writingTo } from '../signing/actions';
import { signedJson } from '../signing/device-key';
import { getAuth } from '../stores/auth.svelte';
import { getConversations } from '../stores/conversations.svelte';
import type { MessageData } from '../stores/messages.svelte';
import { normalizeMessage } from '../stores/normalize';
import { onWsEvent } from '../stores/ws.svelte';
import {
	myself,
	onDevicesChange,
	prepareDevice,
	refreshDevices,
	type Me
} from './devices.svelte';
import { loadConversation, loadPerson, saveConversation } from './key-store';
import {
	conversationCode,
	createEpoch,
	importKey,
	openEpochKey,
	openMessage,
	readEpoch,
	sealMessage,
	type VerifiedEpoch
} from './message-keys';
import { acceptPerson, meetPerson, type Person } from './people';

const MAX_TEXT = 4000;

/** Why a message can't be shown: our device, its key, their new code, or it's not genuine. */
export type Unreadable = 'device' | 'key' | 'code' | 'forged';

export interface ConversationSecurity {
	encrypted: boolean;
	/** Thirty digits, the same for both people. Empty until both have a device. */
	code: string[];
	/** They have a device to encrypt for, with the keys that are needed now. */
	peerReady: boolean;
	/** The other person started over: their code has to be accepted first. */
	changed: boolean;
}

interface Context {
	channel: string;
	encrypted: boolean;
	me: Me | null;
	peer: Person | null;
	served: ConversationEncryption;
	/** Verified, with the key when this device was given it. */
	epochs: Map<number, { epoch: VerifiedEpoch; key: CryptoKey | null }>;
	latest: number;
	security: ConversationSecurity;
}

const contexts = new Map<string, Promise<Context>>();
/** Every conversation looked at, also when loading it failed. */
const visited = new Set<string>();
const shown = new SvelteMap<string, ConversationSecurity>();
const listeners = new Set<(channel: string) => void>();

/** Undefined until `loadSecurity` is done. */
export const getSecurity = (channel: string) => shown.get(channel);

/** Runs when messages that couldn't be opened are worth another try. */
export function onSecurityChange(run: (channel: string) => void): void {
	listeners.add(run);
}

const path = (channel: string) => `/channels/${encodeURIComponent(channel)}/encryption`;

export async function loadSecurity(channel: string): Promise<ConversationSecurity | undefined> {
	await contextOf(channel);
	return shown.get(channel);
}

function contextOf(channel: string): Promise<Context> {
	const existing = contexts.get(channel);
	if (existing) return existing;
	visited.add(channel);
	const loading: Promise<Context> = load(channel).then((loaded) => {
		// A newer load took over, so this answer may be out of date.
		if (contexts.get(channel) !== loading) return contextOf(channel);
		shown.set(channel, loaded.security);
		return loaded;
	});
	contexts.set(channel, loading);
	loading.catch(() => {
		if (contexts.get(channel) === loading) contexts.delete(channel);
	});
	return loading;
}

function reload(channel: string): Promise<Context> {
	contexts.delete(channel);
	return contextOf(channel);
}

async function load(channel: string): Promise<Context> {
	const me = myself();
	const query = me ? `?device=${me.device.id}` : '';
	const served = await idpJson<ConversationEncryption>(`${path(channel)}${query}`);
	const context: Context = {
		channel,
		encrypted: served.encrypted,
		me,
		peer: null,
		served,
		epochs: new Map(),
		latest: served.epochs.length,
		security: { encrypted: false, code: [], peerReady: false, changed: false }
	};
	const did = me?.did ?? getAuth().identity?.did ?? '';
	const known = await loadConversation(did, channel).catch(() => undefined);
	const them = served.people.find((p) => p.did !== did && p.former !== did);
	const listed = getConversations().find(channel)?.other_user_id;
	if (them) {
		// Someone whose ID changed is still who we know, as long as we do know
		// them: `meetPerson` then holds them to it.
		const is = (id: string) => id === them.did || id === them.former;
		const lost =
			known && known.peer !== them.did && !(await loadPerson(did, known.peer).catch(() => null));
		if ((known && !is(known.peer)) || (listed && !is(listed)) || lost) {
			throw new Error('This conversation is not with who it seems to be');
		}
	}
	// Whatever the server says later, nothing goes out in plain text again.
	context.encrypted ||= !!known;

	let code: string[] = [];
	let peerReady = !!them?.logs.length;
	if (me && them) {
		if (context.encrypted && !known) await saveConversation(did, { channel, peer: them.did });
		context.peer = await meetPerson(did, them, context.encrypted, known?.peer);
		await openEpochs(context, me, context.peer);
		const theirs = context.peer.offered.at(-1) ?? context.peer.logs.at(-1);
		peerReady = theirs?.version === 2;
		if (theirs) {
			code = await conversationCode([
				{ did, root: me.log.root },
				{ did: them.did, root: theirs.root }
			]);
		}
	}
	context.security = {
		encrypted: context.encrypted,
		code,
		peerReady,
		changed: context.encrypted && !!context.peer?.offered.length
	};
	return context;
}

const logsOf = (me: Me, peer: Person): DeviceLog[] => [...me.person.logs, ...peer.logs];

const keysOf = (logs: DeviceLog[], id: string): DeviceKeys | undefined =>
	logs.find((log) => log.devices.has(id))?.devices.get(id);

async function openEpochs(context: Context, me: Me, peer: Person): Promise<void> {
	const logs = logsOf(me, peer);
	const verified = await Promise.all(
		context.served.epochs.map((signed) =>
			readEpoch(signed, context.channel, [me.person.logs, peer.logs])
		)
	);
	let version = 1;
	for (const epoch of verified.filter((e) => e !== null).sort((a, b) => a.epoch - b.epoch)) {
		// Once both have the new keys, nobody goes back to the old ones.
		if (epoch.version < version) continue;
		version = epoch.version;
		const bytes = await epochKey(context, me, logs, epoch);
		context.epochs.set(epoch.epoch, { epoch, key: bytes && (await importKey(bytes)) });
	}
}

async function epochKey(
	{ served }: Context,
	me: Me,
	logs: DeviceLog[],
	epoch: VerifiedEpoch
): Promise<Uint8Array<ArrayBuffer> | null> {
	const row = served.keys.find((k) => k.epoch === epoch.epoch);
	const by = row && keysOf(logs, row.by);
	if (!by) return null;
	return openEpochKey(me.device, epoch, row.sealed, by).catch(() => null);
}

// ── Reading ──

/**
 * Which message an encrypted text belongs to. Without it a server could show
 * one text twice, or as an edit of something else.
 */
const seen = { rows: new Map<string, string>(), texts: new Map<string, string>() };

function belongsTo(row: string, text: string): boolean {
	if ((seen.rows.get(text) ?? row) !== row || (seen.texts.get(row) ?? text) !== text) return false;
	seen.rows.set(text, row);
	seen.texts.set(row, text);
	return true;
}

/** The message as written, or with a reason why it can't be read. */
export async function openMessageRow(message: MessageData): Promise<MessageData> {
	const encrypted = message.encrypted;
	if (!encrypted) return message;
	const hidden = {
		...message,
		content: '',
		attachments: [],
		reply_to: [],
		embeds: [],
		poll: undefined,
		thread: undefined,
		written_at: undefined
	};
	const failed = (unreadable: Unreadable): MessageData => ({ ...hidden, unreadable });

	const parsed = EncryptedSchema.safeParse(encrypted);
	if (!parsed.success) return failed('forged');
	let context: Context;
	try {
		context = await contextOf(message.channel_id);
		if (parsed.data.epoch > context.latest) context = await reload(message.channel_id);
	} catch {
		return failed('key');
	}
	const { me, peer } = context;
	if (!me || !peer) return failed('device');
	const wrote = (p: Person) =>
		p.did === message.sender_id || p.logs.some((log) => log.did === message.sender_id);
	const mine = wrote(me.person);
	if (!mine && !wrote(peer)) return failed('forged');
	const entry = context.epochs.get(parsed.data.epoch);
	if (!entry?.key) {
		const given = context.served.keys.some((k) => k.epoch === parsed.data.epoch);
		return failed(!given ? 'key' : peer.offered.length ? 'code' : 'forged');
	}
	try {
		const { epoch, key } = entry;
		const logs = mine ? me.person.logs : peer.logs;
		const payload = await openMessage(epoch, key, logs, parsed.data);
		// Not by the sender's ID, which can change while we look.
		const text = `${message.channel_id} ${mine ? 'me' : 'them'} ${parsed.data.id}`;
		if (!belongsTo(message.id, text)) return failed('forged');
		return {
			...hidden,
			content: payload.text,
			reply_to: payload.reply_to,
			attachments: payload.attachments,
			written_at: payload.at,
			unreadable: undefined
		};
	} catch {
		return failed('forged');
	}
}

const MAX_DELAY = 5 * 60 * 1000;

/** The server dates a message differently than whoever wrote it, as when it sends an old one again. */
export const isMisdated = ({ created_at, written_at }: Pick<MessageData, 'created_at' | 'written_at'>) =>
	!!written_at && Math.abs(Date.parse(created_at) - Date.parse(written_at)) > MAX_DELAY;

export const openMessageRows = (messages: Message[]): Promise<MessageData[]> =>
	Promise.all(messages.map((message) => openMessageRow(normalizeMessage(message))));

// ── Writing ──

async function ready(channel: string): Promise<Context & { me: Me; peer: Person }> {
	const context = await contextOf(channel);
	const { me, peer } = context;
	if (!me || !peer) throw new Error('This device has to be approved first');
	if (peer.offered.length) throw new Error('Their security code changed. Accept it first.');
	return { ...context, me, peer };
}

/** The key for what is said now: a new one whenever somebody's devices changed. */
async function currentEpoch(channel: string) {
	const { me, peer, epochs, latest } = await ready(channel);
	const theirs = peer.logs.at(-1);
	if (!theirs) throw new Error('They have no device for encrypted messages yet');
	const { log } = me;
	if (log.version < 2 || log.did !== me.did) {
		throw new Error("This device couldn't get its new keys yet. Reload Slyng to try again.");
	}
	if (theirs.version < 2) {
		throw new Error('They have to open the new version of Slyng before you can write to them');
	}
	const entry = epochs.get(latest);
	if (entry?.key && entry.epoch.heads.includes(log.head) && entry.epoch.heads.includes(theirs.head)) {
		return { me, epoch: entry.epoch, key: entry.key };
	}
	await idpJson(path(channel), {
		method: 'POST',
		body: JSON.stringify(await createEpoch(me.device, channel, latest + 1, [log, theirs]))
	});
	return null;
}

/** Again with what the server has now, when it says things have moved on. */
async function keepingUp<T>(channel: string, attempt: () => Promise<T | null>): Promise<T> {
	for (let tries = 0; tries < 5; tries++) {
		try {
			const result = await attempt();
			if (result !== null) return result;
		} catch (err) {
			if (!(err instanceof RequestError) || err.status !== 409) throw err;
			await refreshDevices();
		}
		await reload(channel);
	}
	throw new Error("Couldn't agree on a key with the server. Try again.");
}

/** One at a time, so messages arrive in the order they were written. */
let writing: Promise<unknown> = Promise.resolve();

async function write(
	channel: string,
	about: Pick<Encrypted, 'id' | 'kind'>,
	payload: MessagePayload,
	request: { path: string; method: string },
	/** For a change: the message, and the action that it changes. */
	edit?: { id: string; edits: string | null }
): Promise<MessageData> {
	if (payload.text.length > MAX_TEXT) {
		throw new Error(`Messages can have up to ${MAX_TEXT} characters`);
	}
	const sending = writing.then(() => keepingUp(channel, async () => {
		const current = await currentEpoch(channel);
		if (!current) return null;
		const { me, epoch, key } = current;
		const encrypted = await sealMessage(me.device, epoch, key, me.log.did, about, payload);
		return signedJson<MessageData>(
			request.path,
			{ method: request.method, body: JSON.stringify({ encrypted }) },
			writingTo(
				{ channel },
				messageBody({ encrypted }, edit && { edits: edit.edits }),
				edit?.id
			)
		);
	}));
	writing = sending.catch(() => {});
	return openMessageRow(await sending);
}

const messages = (channel: string) => `/channels/${encodeURIComponent(channel)}/messages`;

export const sendEncrypted = (channel: string, payload: Omit<MessagePayload, 'at'>) => {
	const at = new Date().toISOString();
	return write(channel, { id: crypto.randomUUID(), kind: 'message' }, { ...payload, at }, {
		path: messages(channel),
		method: 'POST'
	});
};

export function editEncrypted(message: MessageData, text: string): Promise<MessageData> {
	const { reply_to, attachments } = message;
	return write(
		message.channel_id,
		{ id: message.encrypted?.id ?? crypto.randomUUID(), kind: 'edit' },
		{
			text,
			at: message.written_at ?? message.created_at,
			reply_to: Array.isArray(reply_to) ? reply_to : reply_to ? [reply_to] : [],
			attachments: attachments ?? []
		},
		{ path: `${messages(message.channel_id)}/${encodeURIComponent(message.id)}`, method: 'PATCH' },
		{ id: message.id, edits: message.action_id ?? null }
	);
}

// ── Searching ──

const PAGE = 50;

/**
 * Goes back through the history, handing over each page's matches, newest
 * first. Those from before encryption was turned on count as well.
 */
export async function searchOnDevice(
	channel: string,
	matches: (message: MessageData) => boolean,
	found: (matches: MessageData[]) => void,
	signal: AbortSignal
): Promise<void> {
	let before: string | undefined;
	while (!signal.aborted) {
		const page = await api.channels.messages(channel, { before, limit: PAGE });
		const opened = await openMessageRows(page.filter((m) => !m.deleted));
		if (signal.aborted) return;
		found(opened.filter(matches).reverse());
		if (page.length < PAGE) return;
		before = page[0].created_at;
	}
}

// ── Decisions ──

/** For good. False when this device has to be approved first. */
export async function turnOnEncryption(channel: string): Promise<boolean> {
	if (!(await prepareDevice())) return false;
	await reload(channel);
	await keepingUp(channel, () => currentEpoch(channel));
	return true;
}

/** Go on with the other person's new devices. */
export async function acceptChange(channel: string): Promise<void> {
	const { me, peer } = await contextOf(channel);
	if (!me || !peer) throw new Error('This device has to be approved first');
	await acceptPerson(me.did, peer);
	await refresh(channel);
}

// ── Keeping current ──

async function refresh(channel: string): Promise<void> {
	await reload(channel);
	for (const run of listeners) run(channel);
}

/** After the server refused plain text: is this conversation encrypted by now? */
export async function recheckSecurity(channel: string): Promise<boolean> {
	await refresh(channel);
	return !!shown.get(channel)?.encrypted;
}

const refreshAll = (channels: Iterable<string>) => {
	for (const channel of channels) {
		refresh(channel).catch((err) => console.warn('[encryption]', err));
	}
};

onDevicesChange(() => refreshAll([...visited]));

// Back online: what changed in the meantime was not announced to us.
onWsEvent(WsOp.READY, (data) => {
	if (!(data as { error?: string } | null)?.error) refreshAll([...visited]);
});

onWsEvent(WsOp.ENCRYPTION_UPDATE, (data) => {
	const { did, channel_id } = data as { did?: string; channel_id?: string };
	if (channel_id && visited.has(channel_id)) refreshAll([channel_id]);
	if (did && did !== getAuth().identity?.did) refreshWith(did);
});

// Our own is followed in `devices.svelte`.
onWsEvent(WsOp.IDENTITY_CHANGED, (data) => refreshWith((data as IdentityChanged).from));

function refreshWith(did: string): void {
	for (const [channel, loading] of [...contexts]) {
		loading.then(({ served }) => {
			if (served.people.some((p) => p.did === did)) refreshAll([channel]);
		}, () => {});
	}
}
