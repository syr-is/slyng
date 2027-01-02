/**
 * Global mention inbox — the Discord-style "Mentions" feed. Holds the most
 * recent messages that mention the current user across every server they're in,
 * and the posts that do.
 * Seeded from `GET /mentions` and `GET /posts/mentions` on open and kept live by
 * the server's per-user MENTION_ADD and POST_MENTION events (AI.md rule 1: no reload). Dismissal is client-side +
 * ephemeral (AI.md rule 4) — the entry reappears on a fresh fetch if still
 * within the window, matching Discord's "clear from inbox" affordance.
 */

import { WsOp, type FeedUpdate, type PostMention, type PostMentionPage } from '@slyng/types';
import { onWsEvent } from './ws.svelte';
import { idpJson } from '../idp-fetch.js';
import type { SearchMessage } from './message-search.svelte';
import { followIds } from '../utils/rename-id';

export interface MentionEntry extends SearchMessage {
	server_id?: string | null;
}

/** One line of the inbox. */
export type InboxItem =
	| { kind: 'message'; id: string; at: string; message: MentionEntry }
	| { kind: 'post'; id: string; at: string; mention: PostMention };

let entries = $state<MentionEntry[]>([]);
let posts = $state<PostMention[]>([]);
const postId = ({ did, local_id }: { did: string; local_id: string }) => `post:${did}/${local_id}`;
const items = $derived<InboxItem[]>(
	[
		...entries.map((message) => ({
			kind: 'message' as const,
			id: message.id,
			at: message.created_at,
			message
		})),
		...posts.map((mention) => ({
			kind: 'post' as const,
			id: postId(mention.post),
			at: mention.created_at,
			mention
		}))
	].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
);
let loading = $state(false);
let loaded = $state(false);
const dismissed = new Set<string>();

export function getMentionInbox() {
	return {
		get entries() {
			return entries;
		},
		/** Messages and posts together, newest first. */
		get items() {
			return items;
		},
		get loading() {
			return loading;
		},
		get loaded() {
			return loaded;
		},
		/** Unseen count for the inbox badge. */
		get count() {
			return items.length;
		}
	};
}

export async function loadMentionInbox(): Promise<void> {
	loading = true;
	try {
		const [res] = await Promise.all([
			idpJson<{ items: MentionEntry[]; total: number }>('/mentions?limit=50'),
			loadPosts()
		]);
		entries = res.items.filter((e) => !dismissed.has(e.id));
		loaded = true;
	} finally {
		loading = false;
	}
}

/** A server from before 1.4.3 has none, which is no reason to show no messages. */
async function loadPosts(): Promise<void> {
	const page = await idpJson<PostMentionPage>('/posts/mentions?limit=50').catch(() => null);
	if (page) posts = page.items.filter(({ post }) => !dismissed.has(postId(post)));
}

export function dismissMention(id: string): void {
	dismissed.add(id);
	posts = posts.filter(({ post }) => postId(post) !== id);
	entries = entries.filter((e) => e.id !== id);
}

export function clearMentionInbox(): void {
	entries = [];
	posts = [];
	loaded = false;
	dismissed.clear();
}

onWsEvent(WsOp.MENTION_ADD, (data) => {
	const d = data as {
		message?: MentionEntry;
		channel_name?: string;
		server_id?: string;
	};
	if (!d.message || dismissed.has(d.message.id)) return;
	const entry: MentionEntry = {
		...d.message,
		channel_name: d.channel_name ?? d.message.channel_name ?? null,
		server_id: d.server_id ?? null
	};
	entries = [entry, ...entries.filter((e) => e.id !== entry.id)];
});

onWsEvent(WsOp.POST_MENTION, (data) => {
	const mention = data as PostMention;
	const id = postId(mention.post);
	if (dismissed.has(id)) return;
	posts = [mention, ...posts.filter(({ post }) => postId(post) !== id)];
});

// It may be deleted, or not mention anyone any more.
onWsEvent(WsOp.FEED_UPDATE, (data) => {
	const update = data as FeedUpdate;
	if (!posts.some(({ post }) => postId(post) === postId(update))) return;
	if (update.kind === 'gone') posts = posts.filter(({ post }) => postId(post) !== postId(update));
	else void loadPosts();
});

followIds(() => [entries, posts]);
