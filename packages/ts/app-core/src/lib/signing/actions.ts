/** What this device signs: writing, changing and deleting messages, pins, and moderation. */

import {
	memberBody,
	messageBody,
	type MemberChange,
	type MessageChange,
	type SentMessage
} from '@slyng/key-trees';
import type { TimeoutMember } from '@slyng/types';
import type { Message } from '@slyng/client';
import { signedJson, type Doing } from './device-key.js';

/** Where a message is. Without a server it is a direct message or a group. */
export interface Place {
	server?: string | null;
	channel: string;
}

const part = encodeURIComponent;
const messages = ({ channel }: Place) => `/channels/${part(channel)}/messages`;
const json = (method: string, body: unknown): RequestInit => ({
	method,
	body: JSON.stringify(body)
});

/** What writing, changing or deleting one's own message is called there. */
export function writingTo(
	{ server, channel }: Place,
	body: Doing['body'],
	message?: string
): Doing {
	return {
		action: server ? 'messages.send' : 'dms.send',
		target: { ...(server && { server }), channel, ...(message && { message }) },
		body
	};
}

const moderating = (place: Place, kind: MessageChange, message: string): Doing => ({
	...writingTo(place, { kind }, message),
	action: 'messages.moderate'
});

export const sendMessage = (at: Place, sent: SentMessage & { reply_to?: string[] }) =>
	signedJson<Message>(messages(at), json('POST', sent), writingTo(at, messageBody(sent)));

/** `message` as it is now: the signature says which one it follows. */
export function editMessage(
	at: Place,
	message: { id: string; action_id?: string | null },
	content: string
) {
	const edits = message.action_id ?? null;
	return signedJson<Message>(
		`${messages(at)}/${part(message.id)}`,
		json('PATCH', { content }),
		writingTo(at, messageBody({ content }, { edits }), message.id)
	);
}

export const deleteMessage = (at: Place, id: string, own: boolean) =>
	signedJson(
		`${messages(at)}/${part(id)}`,
		{ method: 'DELETE' },
		own ? writingTo(at, { kind: 'delete' }, id) : moderating(at, 'delete', id)
	);

export const restoreMessage = (at: Place, id: string) =>
	signedJson(
		`${messages(at)}/${part(id)}/restore`,
		{ method: 'POST' },
		moderating(at, 'restore', id)
	);

export const deleteMessageForever = (at: Place, id: string) =>
	signedJson(
		`${messages(at)}/${part(id)}/hard`,
		{ method: 'DELETE' },
		moderating(at, 'delete_forever', id)
	);

export const pinMessage = (at: Place, id: string) =>
	signedJson(
		`/channels/${part(at.channel)}/pins`,
		json('POST', { message_id: id }),
		moderating(at, 'pin', id)
	);

export const unpinMessage = (at: Place, id: string) =>
	signedJson(
		`/channels/${part(at.channel)}/pins/${part(id)}`,
		{ method: 'DELETE' },
		moderating(at, 'unpin', id)
	);

// ── Members ──

const on = (
	server: string,
	member: string,
	kind: MemberChange,
	said?: Parameters<typeof memberBody>[1]
): Doing => ({
	action: 'members.moderate',
	target: { server, member },
	body: memberBody(kind, said)
});
const memberPath = (server: string, member: string) =>
	`/servers/${part(server)}/members/${part(member)}`;
const bans = (server: string) => `/servers/${part(server)}/bans`;

export function kickMember(server: string, member: string, delete_seconds?: number) {
	const query = delete_seconds ? `?delete_seconds=${delete_seconds}` : '';
	return signedJson(
		`${memberPath(server, member)}${query}`,
		{ method: 'DELETE' },
		on(server, member, 'kick', { delete_seconds })
	);
}

export const banMember = (
	server: string,
	member: string,
	said: { reason?: string; delete_seconds?: number }
) =>
	signedJson(
		bans(server),
		json('POST', { user_id: member, ...said }),
		on(server, member, 'ban', said)
	);

export const unbanMember = (server: string, member: string) =>
	signedJson(
		`${bans(server)}/${part(member)}`,
		{ method: 'DELETE' },
		on(server, member, 'unban')
	);

export const timeOutMember = (server: string, member: string, said: TimeoutMember) =>
	signedJson(
		`${memberPath(server, member)}/timeout`,
		json('PUT', said),
		on(server, member, 'timeout', said)
	);

export const endTimeout = (server: string, member: string) =>
	signedJson(
		`${memberPath(server, member)}/timeout`,
		{ method: 'DELETE' },
		on(server, member, 'end_timeout')
	);

/** Mute or deafen someone in every call of a server, or undo it. */
export const setVoiceLimit = (
	server: string,
	member: string,
	limit: 'mute' | 'deafen',
	onOrOff: boolean
) =>
	signedJson(
		`${memberPath(server, member)}/${limit}`,
		{ method: onOrOff ? 'PUT' : 'DELETE' },
		on(server, member, onOrOff ? limit : `un${limit}`)
	);

export const purgeMessages = (server: string, member: string, delete_seconds: number) =>
	signedJson(`${memberPath(server, member)}/purge`, json('POST', { delete_seconds }), {
		...on(server, member, 'purge', { delete_seconds }),
		action: 'messages.moderate'
	});
