/**
 * The open search: what is asked, what was found, and keeping that right while
 * people write. It belongs to a server or a conversation rather than to the
 * page, so results stay while you move between channels.
 */

import { SvelteMap } from 'svelte/reactivity';
import {
	NO_MESSAGE_FILTERS,
	WsOp,
	type IdentityChanged,
	type MessageFilters,
	type MessageOrder
} from '@slyng/types';
import { searchOnDevice, openMessageRow } from '../encryption/conversation-security.svelte';
import { idpJson, RequestError } from '../idp-fetch.js';
import { compareResults, isNarrowed, matchesSearch, searchQuery } from '../utils/message-search';
import { getAuth } from './auth.svelte';
import { getMessages, type MessageData } from './messages.svelte';
import { getThreads } from './threads.svelte';
import { isSubscribed, onWsEvent, subscribeChannels, unsubscribeChannels } from './ws.svelte';

/** A hit, with the name of the channel it lives in. */
export interface SearchMessage extends MessageData {
	channel_name?: string | null;
}

interface SearchPage {
	items: SearchMessage[];
	/** There is more, from here. */
	next?: string;
	/** How far back, or on, the search has got. */
	reached?: string;
}

export type SearchScope = { server: string } | { conversation: string; encrypted: boolean };

const PAGE = 25;
/** The device opens every message to look into it, so it stops at some point. */
export const MAX_ON_DEVICE = 100;

let open = $state(false);
let scope = $state<SearchScope | null>(null);
let text = $state('');
let filters = $state<MessageFilters>(NO_MESSAGE_FILTERS);
let order = $state<MessageOrder>('newest');

let results = $state<SearchMessage[]>([]);
let next = $state<string>();
let reached = $state<string>();
let searching = $state(false);
let searched = $state(false);
let error = $state<string | null>(null);

/** From encrypted messages, by id. */
const onDevice = new SvelteMap<string, SearchMessage>();
let searchingDevice = $state(false);

/** Counts up with every new search, so that a late answer to an older one is dropped. */
let run = 0;
let device: AbortController | undefined;
/** Deleted while a page was on its way. */
let gone = new Set<string>();
/** Threads that only the results need to hear from. */
const listening = new Set<string>();

const canSearch = () => !!text.trim() || isNarrowed(filters);
const same = (a: SearchScope | null, b: SearchScope) => JSON.stringify(a) === JSON.stringify(b);

export function getMessageSearch() {
	return {
		get open() {
			return open;
		},
		get text() {
			return text;
		},
		get filters() {
			return filters;
		},
		get order() {
			return order;
		},
		get results() {
			return results;
		},
		get onDevice() {
			return [...onDevice.values()].sort(compareResults(order));
		},
		get hasMore() {
			return !!next;
		},
		get reached() {
			return reached;
		},
		get searching() {
			return searching;
		},
		get searchingDevice() {
			return searchingDevice;
		},
		/** Something was asked for, so an empty list means that nothing was found. */
		get searched() {
			return searched;
		},
		get error() {
			return error;
		}
	};
}

/** Call it with the place on screen. Another server or conversation starts afresh. */
export function setSearchScope(to: SearchScope): void {
	if (same(scope, to)) return;
	const encryptedNow =
		scope &&
		'conversation' in scope &&
		'conversation' in to &&
		scope.conversation === to.conversation;
	scope = to;
	if (encryptedNow) return void search();
	open = false;
	text = '';
	filters = NO_MESSAGE_FILTERS;
	order = 'newest';
	clearResults();
}

export function openSearch(): void {
	open = true;
}

/** The results stay for the next time. */
export function closeSearch(): void {
	open = false;
}

export function searchFor(change: {
	text?: string;
	filters?: MessageFilters;
	order?: MessageOrder;
}): void {
	text = change.text ?? text;
	filters = change.filters ?? filters;
	order = change.order ?? order;
	void search();
}

function clearResults() {
	run++;
	device?.abort();
	results = [];
	onDevice.clear();
	next = reached = undefined;
	searching = searchingDevice = searched = false;
	error = null;
	stopListening();
}

async function search(): Promise<void> {
	clearResults();
	if (!scope || !canSearch()) return;
	searched = true;
	await Promise.all([more(), searchDevice()]);
}

/** Up to one more page. Long searches come in parts, so this may ask several times. */
export async function more(): Promise<void> {
	if (searching) return;
	const mine = run;
	searching = true;
	error = null;
	gone = new Set();
	try {
		const wanted = results.length + PAGE;
		do {
			const page = await fetchPage(PAGE, next);
			if (mine !== run) return;
			add(page.items);
			({ next, reached } = page);
		} while (next && results.length < wanted);
	} catch (err) {
		if (mine === run) error = err instanceof Error ? err.message : 'Search failed';
	} finally {
		if (mine === run) searching = false;
	}
}

function fetchPage(limit: number, cursor?: string): Promise<SearchPage> {
	if (!scope) throw new Error('Nothing to search');
	const place =
		'server' in scope
			? `/servers/${encodeURIComponent(scope.server)}`
			: `/channels/${encodeURIComponent(scope.conversation)}`;
	const query = searchQuery({ text, filters, order, limit, cursor });
	return idpJson<SearchPage>(`${place}/messages/search?${query}`);
}

function add(items: SearchMessage[]) {
	const known = new Set(results.map((m) => m.id));
	const fresh = items.filter((m) => !known.has(m.id) && !gone.has(m.id));
	results = [...results, ...fresh].sort(compareResults(order));
	const threads = [...new Set(items.map((m) => m.channel_id))].filter((id) => !isSubscribed(id));
	for (const id of threads) listening.add(id);
	if (threads.length) subscribeChannels(threads);
}

function stopListening() {
	const left = [...listening].filter((id) => id !== getMessages().channelId);
	listening.clear();
	if (left.length) unsubscribeChannels(left);
}

async function searchDevice(): Promise<void> {
	if (!scope || !('conversation' in scope) || !scope.encrypted) return;
	const search = (device = new AbortController());
	searchingDevice = true;
	try {
		await searchOnDevice(
			scope.conversation,
			matches,
			(found) => {
				for (const message of found) {
					if (onDevice.size < MAX_ON_DEVICE) onDevice.set(message.id, message);
				}
				if (onDevice.size === MAX_ON_DEVICE) search.abort();
			},
			search.signal
		);
	} catch (err) {
		if (!search.signal.aborted) error = err instanceof Error ? err.message : 'Search failed';
	}
	if (device === search) searchingDevice = false;
}

// ── Live ────────────────────────────────────────────────────────────────────

const parentOf = (channel: string) => getThreads().get(channel)?.parent_id;
const matches = (message: MessageData) =>
	matchesSearch(message, { text, filters }, parentOf(message.channel_id));

/** Whether the results already go as far as this message. Otherwise it comes with a later page. */
function isCovered(message: MessageData): boolean {
	if (!next || !reached) return !searching || order === 'newest';
	const [at, end] = [Date.parse(message.created_at), Date.parse(reached)];
	return order === 'newest' ? at >= end : at <= end;
}

const isHere = (message: MessageData, channelName: (id: string) => string | undefined) =>
	!!scope &&
	('server' in scope
		? !!channelName(message.channel_id)
		: message.channel_id === scope.conversation);

/** Set by the server's page: the names of the channels and threads that are part of it. */
let nameOf: (channel: string) => string | undefined = () => undefined;
export function setSearchChannels(names: typeof nameOf): void {
	nameOf = names;
}

async function changed(row: MessageData) {
	if (!searched || !row.sender_id) return;
	if (row.deleted) return remove(row.id);
	if (row.encrypted) {
		const mine = run;
		if (!scope || !('conversation' in scope) || row.channel_id !== scope.conversation) return;
		const message = await openMessageRow(row);
		if (mine !== run) return;
		// It may have been readable for the server until just now.
		results = results.filter((m) => m.id !== row.id);
		if (!matches(message)) onDevice.delete(row.id);
		else if (onDevice.has(row.id) || onDevice.size < MAX_ON_DEVICE) onDevice.set(row.id, message);
		return;
	}
	const before = results.find((m) => m.id === row.id);
	if (!before && !isHere(row, nameOf)) return;
	const message: SearchMessage = {
		...before,
		...row,
		channel_name: before?.channel_name ?? nameOf(row.channel_id)
	};
	// Its channel was looked at when it was found; for a thread that may be all we know.
	const inChannel = before && filters.channels.length ? { ...filters, channels: [] } : filters;
	const fits = matchesSearch(message, { text, filters: inChannel }, parentOf(row.channel_id));
	if (!fits) return remove(row.id, false);
	if (!before && !isCovered(message)) return;
	results = [...results.filter((m) => m.id !== row.id), message].sort(compareResults(order));
}

function remove(id: string, forGood = true) {
	if (forGood) gone.add(id);
	if (results.some((m) => m.id === id)) results = results.filter((m) => m.id !== id);
	onDevice.delete(id);
}

const onChange = (data: unknown) => void changed(data as MessageData);
onWsEvent(WsOp.MESSAGE_CREATE, onChange);
onWsEvent(WsOp.MESSAGE_UPDATE, onChange);
onWsEvent(WsOp.MESSAGE_DELETE, (data) => remove((data as { id: string }).id));

onWsEvent(WsOp.PIN_REMOVE, (data) => {
	if (filters.pinned) remove((data as { message_id: string }).message_id, false);
});
onWsEvent(WsOp.PIN_ADD, () => {
	if (filters.pinned) refreshSoon();
});

// What you may read has changed, or messages came while we weren't connected.
let timer: ReturnType<typeof setTimeout> | undefined;
function refreshSoon() {
	if (!searched) return;
	clearTimeout(timer);
	timer = setTimeout(() => void refresh(), 500);
}

/** The same search again, without emptying the list in the meantime. */
async function refresh(): Promise<void> {
	if (!searched || searching) return;
	const mine = run;
	try {
		const page = await fetchPage(Math.min(Math.max(results.length, PAGE), 50));
		if (mine !== run || searching) return;
		results = [];
		add(page.items);
		({ next, reached } = page);
	} catch (err) {
		// Not here any more, so what was found isn't yours to see either.
		if (mine === run && err instanceof RequestError && err.status === 403) clearResults();
	}
}

for (const op of [
	WsOp.READY,
	WsOp.CHANNEL_DELETE,
	WsOp.PERMISSION_OVERRIDE_UPDATE,
	WsOp.ROLE_UPDATE,
	WsOp.ROLE_DELETE
]) {
	onWsEvent(op, refreshSoon);
}
onWsEvent(WsOp.MEMBER_UPDATE, (data) => {
	if ((data as { user_id?: string }).user_id === getAuth().identity?.did) refreshSoon();
});
onWsEvent(WsOp.IDENTITY_CHANGED, (data) => {
	const { from, to } = data as IdentityChanged;
	const renamed = (dids: string[]) => dids.map((did) => (did === from ? to : did));
	filters = {
		...filters,
		senders: renamed(filters.senders),
		mentions: renamed(filters.mentions)
	};
	refreshSoon();
});
