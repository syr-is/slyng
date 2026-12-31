import { NO_MESSAGE_FILTERS, type MessageFilters } from '@slyng/types';
import { describe, expect, it } from 'vitest';
import type { MessageData } from '../stores/messages.svelte';
import { countFilters, matchesSearch, searchQuery } from './message-search';

const message = (extra: Partial<MessageData> = {}): MessageData => ({
	id: 'message:a',
	channel_id: 'channel:lounge',
	sender_id: 'did:syr:maren',
	content: 'The Marmalade jar, https://a.example',
	type: 'text',
	created_at: new Date('2026-05-31T23:30:00').toISOString(),
	...extra
});
const fits = (
	filters: Partial<MessageFilters>,
	text = '',
	extra: Partial<MessageData> = {},
	parent?: string
) =>
	matchesSearch(message(extra), { text, filters: { ...NO_MESSAGE_FILTERS, ...filters } }, parent);

describe('a message that arrives while a search is open', () => {
	it('is looked at as the server would', () => {
		expect(fits({}, ' MALADE jar ')).toBe(true);
		expect(fits({}, 'jar marmalade')).toBe(false);
		expect(fits({ senders: ['did:syr:teo', 'did:syr:maren'] })).toBe(true);
		expect(fits({ senders: ['did:syr:teo'] })).toBe(false);
		expect(fits({ mentions: ['did:syr:teo'] }, '', { mentions: ['did:syr:teo'] })).toBe(true);
		expect(fits({ has: ['image', 'link'] })).toBe(true);
		expect(fits({ has: ['image'] })).toBe(false);
		expect(fits({ author: 'bots' })).toBe(false);
		expect(fits({ author: 'bots' }, '', { from_bot: true })).toBe(true);
		expect(fits({ pinned: true })).toBe(false);
		expect(fits({}, '', { deleted: true })).toBe(false);
	});
	it('counts for the channel its thread is in', () => {
		const inThread = { channel_id: 'channel:thread' };
		expect(fits({ channels: ['channel:lounge'] }, '', inThread, 'channel:lounge')).toBe(true);
		expect(fits({ channels: ['channel:lounge'] }, '', inThread)).toBe(false);
	});
	it('belongs to the whole of its day, where the reader is', () => {
		expect(fits({ since: '2026-05-31', until: '2026-05-31' })).toBe(true);
		expect(fits({ until: '2026-05-30' })).toBe(false);
		expect(fits({ since: '2026-06-01' })).toBe(false);
	});
	it('can be found by the name of a file only if it is encrypted', () => {
		const attachments = [{ url: 'u', filename: 'garden.png', mime_type: 'image/png', size: 1 }];
		expect(fits({}, 'garden', { attachments })).toBe(false);
		expect(fits({}, 'garden', { attachments, encrypted: {} as MessageData['encrypted'] })).toBe(
			true
		);
	});
});

it('asks for what was chosen and nothing else', () => {
	const filters: MessageFilters = {
		...NO_MESSAGE_FILTERS,
		senders: ['did:syr:a', 'did:syr:b'],
		has: ['poll'],
		until: '2026-05-31'
	};
	expect(countFilters(filters)).toBe(4);
	const query = searchQuery({ text: ' tea & cake ', filters, order: 'oldest', limit: 25 });
	expect(Object.fromEntries(new URLSearchParams(query))).toEqual({
		q: 'tea & cake',
		sender_id: 'did:syr:a,did:syr:b',
		has: 'poll',
		until: new Date('2026-05-31T23:59:59.999').toISOString(),
		order: 'oldest',
		limit: '25',
		partial: 'true'
	});
});
