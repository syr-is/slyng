/**
 * End-to-end encryption of direct messages: whether a conversation has it, who
 * can read it, and opening and sealing what is said in it.
 */

import {
	EncryptedSchema,
	WsOp,
	trustedNow,
	type ConversationEncryption,
	type DeviceApprove,
	type DeviceKeys,
	type DeviceLog,
	type DeviceRequest,
	type Encrypted,
	type MessagePayload
} from '@slyng/types';
import type { Message } from '@slyng/client';
import { SvelteMap } from 'svelte/reactivity';
import { api } from '../api';
import { RequestError, idpJson } from '../idp-fetch';
import { getAuth } from '../stores/auth.svelte';
import { getConversations, loadConversations } from '../stores/conversations.svelte';
import type { MessageData } from '../stores/messages.svelte';
import { normalizeMessage } from '../stores/normalize';
import { onWsEvent } from '../stores/ws.svelte';
import {
	makeHandover,
	myself,
	onDevicesChange,
	prepareDevice,
	refreshDevices,
	type Me
} from './devices.svelte';
import { loadConversation, saveConversation } from './key-store';
import {
	changeDevices,
	conversationCode,
	createEpoch,
	importKey,
	openEpochKey,
	openMessage,
	passKeyOn,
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
	/** They have a device to encrypt for. */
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
	const did = getAuth().identity?.did ?? '';
	const known = await loadConversation(did, channel).catch(() => undefined);
	const them = served.people.find((p) => p.did !== did);
	const listed = getConversations().find(channel)?.other_user_id;
	if (them && ((known && known.peer !== them.did) || (listed && listed !== them.did))) {
		throw new Error('This conversation is not with who it seems to be');
	}
	// Whatever the server says later, nothing goes out in plain text again.
	context.encrypted ||= !!known;

	let code: string[] = [];
	if (me && them) {
		if (context.encrypted && !known) await saveConversation(did, { channel, peer: them.did });
		context.peer = await meetPerson(did, them.did, them.logs, context.encrypted);
		await openEpochs(context, me, context.peer);
		const theirs = context.peer.offered.at(-1) ?? context.peer.logs.at(-1);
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
		peerReady: !!them?.logs.length,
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
		context.served.epochs.map((signed) => readEpoch(signed, context.channel, logs))
	);
	for (const epoch of verified) {
		if (!epoch) continue;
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
	const entry = context.epochs.get(parsed.data.epoch);
	if (!entry?.key) {
		const given = context.served.keys.some((k) => k.epoch === parsed.data.epoch);
		return failed(!given ? 'key' : peer.offered.length ? 'code' : 'forged');
	}
	try {
		const { epoch, key } = entry;
		const payload = await openMessage(
			epoch,
			key,
			logsOf(me, peer),
			message.sender_id,
			parsed.data
		);
		if (!belongsTo(message.id, `${message.sender_id} ${parsed.data.id}`)) return failed('forged');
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
	const entry = epochs.get(latest);
	const { log } = me;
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
	request: { path: string; method: string }
): Promise<MessageData> {
	if (payload.text.length > MAX_TEXT) {
		throw new Error(`Messages can have up to ${MAX_TEXT} characters`);
	}
	const sending = writing.then(() => keepingUp(channel, async () => {
		const current = await currentEpoch(channel);
		if (!current) return null;
		const { me, epoch, key } = current;
		const encrypted = await sealMessage(me.device, epoch, key, me.did, about, payload);
		return idpJson<MessageData>(request.path, {
			method: request.method,
			body: JSON.stringify({ encrypted })
		});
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
		{ path: `${messages(message.channel_id)}/${encodeURIComponent(message.id)}`, method: 'PATCH' }
	);
}

// ── Searching ──

const PAGE = 50;

/** Goes back through the history, handing over each page's matches, newest first. */
export async function searchMessages(
	channel: string,
	query: string,
	found: (matches: MessageData[]) => void,
	signal: AbortSignal
): Promise<void> {
	const wanted = query.toLowerCase();
	let before: string | undefined;
	while (!signal.aborted) {
		const page = await api.channels.messages(channel, { before, limit: PAGE });
		const opened = await openMessageRows(page.filter((m) => !m.deleted));
		if (signal.aborted) return;
		found(
			opened
				.filter(({ content, attachments }) =>
					[content, ...(attachments ?? []).map((a) => a.filename)].some((text) =>
						text.toLowerCase().includes(wanted)
					)
				)
				.reverse()
		);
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

/** Let another device of yours in, with all this one can read. */
export async function approveDevice(request: DeviceRequest): Promise<void> {
	for (let tries = 0; ; tries++) {
		try {
			await approve(request);
			break;
		} catch (err) {
			if (!(err instanceof RequestError) || err.status !== 409 || tries === 2) throw err;
			await refreshDevices();
		}
	}
	await refreshDevices();
}

async function approve(request: DeviceRequest): Promise<void> {
	const me = myself();
	if (!me) throw new Error('This device has to be approved first');
	await loadConversations();
	const channels = getConversations().list.filter((c) => c.encrypted);
	const contexts = await Promise.all(channels.map((c) => reload(c.id)));
	const passed = contexts.flatMap((context) => {
		const { peer } = context;
		if (!peer) return [];
		return [...context.epochs.values()].map(async ({ epoch }) => {
			const key = await epochKey(context, me, logsOf(me, peer), epoch);
			if (!key) return null;
			const sealed = await passKeyOn(me.device, request, epoch, key);
			return { channel_id: context.channel, epoch: epoch.epoch, sealed };
		});
	});
	const body: DeviceApprove = {
		keys: (await Promise.all(passed)).filter((k) => k !== null),
		held: contexts.reduce((total, c) => total + c.served.keys.length, 0),
		entry: await changeDevices(me.device, me.did, me.log, { add: request }),
		handover: await makeHandover(me, request)
	};
	await idpJson('/encryption/devices/approve', { method: 'POST', body: JSON.stringify(body) });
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
	if (!did || did === getAuth().identity?.did) return;
	for (const [channel, loading] of [...contexts]) {
		loading.then(({ served }) => {
			if (served.people.some((p) => p.did === did)) refreshAll([channel]);
		}, () => {});
	}
});
