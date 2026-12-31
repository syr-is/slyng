import { contentKinds, type MessageFilters, type MessageOrder } from '@slyng/types';
import type { MessageData } from '../stores/messages.svelte';

const startOf = (day: string) => new Date(`${day}T00:00:00`);
const endOf = (day: string) => new Date(`${day}T23:59:59.999`);

export const isNarrowed = (filters: MessageFilters) => countFilters(filters) > 0;

export function countFilters(f: MessageFilters): number {
	const lists = [f.senders, f.mentions, f.channels, f.has];
	const rest = [f.author !== 'anyone', f.pinned, f.since, f.until];
	return lists.reduce((sum, list) => sum + list.length, 0) + rest.filter(Boolean).length;
}

/** The address of a page of results. Days are the reader's own, from midnight to midnight. */
export function searchQuery({
	text,
	filters,
	order,
	limit,
	cursor
}: {
	text: string;
	filters: MessageFilters;
	order: MessageOrder;
	limit: number;
	cursor?: string;
}): string {
	const params = {
		q: text.trim(),
		sender_id: filters.senders.join(','),
		mentions: filters.mentions.join(','),
		channel_id: filters.channels.join(','),
		has: filters.has.join(','),
		author: filters.author === 'anyone' ? '' : filters.author,
		pinned: filters.pinned ? 'true' : '',
		since: filters.since && startOf(filters.since).toISOString(),
		until: filters.until && endOf(filters.until).toISOString(),
		order,
		cursor: cursor ?? '',
		limit: String(limit),
		partial: 'true'
	};
	return new URLSearchParams(Object.entries(params).filter(([, value]) => value)).toString();
}

/** What the server looks for, for messages that arrive or change while a search is open. */
export function matchesSearch(
	message: MessageData,
	{ text, filters }: { text: string; filters: MessageFilters },
	/** The channel a thread belongs to. */
	parent?: string
): boolean {
	const q = text.trim().toLowerCase();
	// The server can't read the names of encrypted files, but this device can.
	const texts = message.encrypted
		? [message.content, ...(message.attachments ?? []).map((a) => a.filename)]
		: [message.content];
	const mentions = (message.mentions ?? []) as string[];
	const kinds = contentKinds(message);
	const at = new Date(message.created_at);
	return (
		!message.deleted &&
		(!q || texts.some((part) => part?.toLowerCase().includes(q))) &&
		(!filters.senders.length || filters.senders.includes(message.sender_id)) &&
		(!filters.mentions.length || filters.mentions.some((did) => mentions.includes(did))) &&
		(!filters.channels.length ||
			filters.channels.includes(message.channel_id) ||
			(!!parent && filters.channels.includes(parent))) &&
		(!filters.has.length || filters.has.some((kind) => kinds.includes(kind))) &&
		(filters.author === 'anyone' || (filters.author === 'bots') === !!message.from_bot) &&
		(!filters.pinned || !!message.pinned) &&
		(!filters.since || at >= startOf(filters.since)) &&
		(!filters.until || at <= endOf(filters.until))
	);
}

export const compareResults =
	(order: MessageOrder) =>
	(a: MessageData, b: MessageData): number => {
		const diff =
			Date.parse(a.created_at) - Date.parse(b.created_at) ||
			(a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
		return order === 'newest' ? -diff : diff;
	};
