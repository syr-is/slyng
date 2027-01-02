/** Your direct and group messages, kept current while the app is open. */

import {
	WsOp,
	type CreateGroup,
	type DmRequestAnswer,
	type DmRequestContext,
	type DmRequestUpdate,
	type DmState,
	type UpdateGroup
} from '@slyng/types';
import { idpJson } from '../idp-fetch.js';
import { setChannelUsers, type ChannelUser } from '../voice/voice-state.svelte';
import { getAuth } from './auth.svelte';
import { normalizeDmChannel, type DmChannelRow, type DmChannelView } from './normalize';
import { displayName, resolveProfile } from './profiles.svelte';
import { getRelations } from './relations.svelte';
import { onWsEvent } from './ws.svelte';
import { followIds } from '../utils/rename-id';

let list = $state<DmChannelView[]>([]);
let loaded = $state(false);

const auth = getAuth();
const relations = getRelations();

export function getConversations() {
	return {
		get list() {
			return list;
		},
		/** Message requests waiting for an answer. */
		get requests() {
			return list.filter((c) => c.state === 'request' && !c.is_ignored);
		},
		get loaded() {
			return loaded;
		},
		find: (id: string) => list.find((c) => c.id === id)
	};
}

export async function loadConversations(): Promise<void> {
	list = (await idpJson<DmChannelRow[]>('/users/@me/channels')).map(normalizeDmChannel);
	loaded = true;
}

/** Who is in a call right now, for the ones that started before you came. */
export async function loadDirectCalls(): Promise<void> {
	const calls = await idpJson<Record<string, ChannelUser[]>>('/users/@me/voice-states');
	for (const [id, users] of Object.entries(calls)) setChannelUsers(id, users);
}

/** A group's name, or who is in it when it has none. */
export function conversationName(c: DmChannelView): string {
	if (c.type !== 'group') {
		const did = c.other_user_id;
		if (!did) return 'Direct Message';
		const instance = c.other_user_instance_url ?? relations.instanceFor(did);
		return displayName(resolveProfile(did, instance), did);
	}
	if (c.name) return c.name;
	const others = c.participants.filter((p) => p.user_id !== auth.identity?.did);
	if (!others.length) return 'Just you';
	return others
		.map((p) => displayName(resolveProfile(p.user_id, p.instance_url), p.user_id))
		.join(', ');
}

const request = (id: string) => `/channels/${encodeURIComponent(id)}/request`;

export const loadRequestContext = (id: string) => idpJson<DmRequestContext>(request(id));

export async function answerRequest(id: string, action: DmRequestAnswer['action']): Promise<void> {
	const { state } = await idpJson<{ state: DmState }>(request(id), {
		method: 'POST',
		body: JSON.stringify({ action })
	});
	applyState({ channel_id: id, state });
}

function applyState({ channel_id, state }: DmRequestUpdate): void {
	if (state === 'declined') {
		list = list.filter((c) => c.id !== channel_id);
		return;
	}
	const known = list.find((c) => c.id === channel_id);
	if (!known) return refresh();
	known.state = state;
	if (state === 'accepted') known.awaiting = false;
}

const group = (id: string) => `/groups/${encodeURIComponent(id)}`;

export async function createGroup(input: CreateGroup): Promise<string> {
	const { id } = await idpJson<{ id: string }>('/groups', {
		method: 'POST',
		body: JSON.stringify(input)
	});
	await loadConversations();
	return id;
}

export const updateGroup = (id: string, input: UpdateGroup) =>
	idpJson(group(id), { method: 'PATCH', body: JSON.stringify(input) });

export const addToGroup = (id: string, user_id: string) =>
	idpJson(`${group(id)}/members`, { method: 'POST', body: JSON.stringify({ user_id }) });

export const removeFromGroup = (id: string, did: string) =>
	idpJson(`${group(id)}/members/${encodeURIComponent(did)}`, { method: 'DELETE' });

const refresh = () => void loadConversations().catch((err) => console.warn('[conversations]', err));

// Back online: some of the events below may have been missed.
onWsEvent(WsOp.READY, () => {
	if (loaded) refresh();
});
onWsEvent(WsOp.DM_CHANNEL_CREATE, refresh);
onWsEvent(WsOp.DM_REQUEST_UPDATE, (data) => applyState(data as DmRequestUpdate));
onWsEvent(WsOp.BLOCK_UPDATE, refresh);
onWsEvent(WsOp.BLOCKED_BY_UPDATE, refresh);
onWsEvent(WsOp.IGNORE_UPDATE, refresh);
onWsEvent(WsOp.ENCRYPTION_UPDATE, (data) => {
	const { channel_id } = data as { channel_id?: string };
	if (channel_id && !list.find((c) => c.id === channel_id)?.encrypted) refresh();
});
onWsEvent(WsOp.GROUP_UPDATE, (data) => {
	const { channel_id, removed } = data as { channel_id: string; removed?: boolean };
	if (removed) list = list.filter((c) => c.id !== channel_id);
	else refresh();
});

followIds(() => [list]);
