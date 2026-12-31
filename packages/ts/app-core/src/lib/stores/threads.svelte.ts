/** Threads on the server you have open: the ones you follow, and the one on screen. */

import { SvelteMap } from 'svelte/reactivity';
import {
	isArchived,
	WsOp,
	type CreateThread,
	type Thread,
	type ThreadView,
	type UpdateThread
} from '@slyng/types';
import { idpJson } from '../idp-fetch.js';
import { getAuth } from './auth.svelte';
import { onWsEvent } from './ws.svelte';
import { followIds } from '../utils/rename-id';

const threads = new SvelteMap<string, ThreadView>();
let onScreen: string | null = null;
const auth = getAuth();

export function getThreads() {
	return {
		get: (id: string) => threads.get(id),
		/** What the sidebar shows under a channel. */
		under: (channelId: string) =>
			[...threads.values()]
				.filter((t) => t.parent_id === channelId && t.following && !isArchived(t))
				.sort((a, b) => a.name.localeCompare(b.name))
	};
}

const channel = (id: string) => `/channels/${encodeURIComponent(id)}`;
const keep = (thread: ThreadView) => {
	threads.set(thread.id, thread);
	return thread;
};

export async function loadFollowedThreads(serverId: string): Promise<void> {
	const list = await idpJson<ThreadView[]>(`/servers/${encodeURIComponent(serverId)}/threads`);
	// The one on screen may not be followed, and is still needed.
	for (const id of threads.keys()) if (id !== onScreen) threads.delete(id);
	list.forEach(keep);
}

export const loadThread = async (id: string) =>
	keep(await idpJson<ThreadView>(`${channel(id)}/thread`));

export const listThreads = (channelId: string, archived: boolean, offset: number) =>
	idpJson<{ items: Thread[]; total: number }>(
		`${channel(channelId)}/threads?archived=${archived}&limit=25&offset=${offset}`
	);

export const startThread = async (channelId: string, input: CreateThread) =>
	keep(
		await idpJson<ThreadView>(`${channel(channelId)}/threads`, {
			method: 'POST',
			body: JSON.stringify(input)
		})
	);

export const updateThread = async (id: string, input: UpdateThread) =>
	keep(
		await idpJson<ThreadView>(`${channel(id)}/thread`, {
			method: 'PATCH',
			body: JSON.stringify(input)
		})
	);

export const setFollowing = async (id: string, follow: boolean) =>
	keep(
		await idpJson<ThreadView>(`${channel(id)}/thread/follow`, { method: follow ? 'PUT' : 'DELETE' })
	);

/** The thread being looked at, which counts as read for as long as it is. */
export function setThreadOnScreen(id: string | null): void {
	onScreen = id;
	if (id) markRead(id);
}

function markRead(id: string) {
	const thread = threads.get(id);
	if (!thread?.following) return;
	if (thread.unread) threads.set(id, { ...thread, unread: false });
	idpJson(`${channel(id)}/thread/read`, { method: 'POST' }).catch((err) =>
		console.warn('[threads] could not mark as read', err)
	);
}

onWsEvent(WsOp.THREAD_UPDATE, (data) => {
	const { thread, sender_id } = data as {
		thread: Thread & Partial<ThreadView>;
		sender_id?: string;
	};
	const known = threads.get(thread.id);
	if (!known && thread.following === undefined) return;
	const news = !!sender_id && sender_id !== auth.identity?.did;
	threads.set(thread.id, {
		...thread,
		following: thread.following ?? known?.following ?? false,
		unread: thread.unread ?? (known?.unread || (news && !!known?.following))
	});
	if (onScreen === thread.id && (news || thread.unread)) markRead(thread.id);
});

onWsEvent(WsOp.CHANNEL_DELETE, (data) => {
	const { id } = data as { id: string };
	for (const thread of threads.values()) {
		if (thread.id === id || thread.parent_id === id) threads.delete(thread.id);
	}
});

followIds(() => [threads]);
