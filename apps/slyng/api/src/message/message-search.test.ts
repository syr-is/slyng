import { describe, expect, it, vi } from 'vitest';
import { contentKinds } from '@slyng/types';
import { RecordId } from 'surrealdb';
import {
	cursorToPlace,
	placeToCursor,
	searchPage,
	type SearchPage,
	type Stretch
} from './message-search';
import type { DmRequestService } from '../relation/dm-request.service';
import { MessageMarksService } from './message-marks.service';
import type { MessageRepository, MessageRow } from './message.repository';

const START = Date.UTC(2026, 0, 1);
const HOUR = 3600_000;
const row = (id: string, at: number, extra: Partial<MessageRow> = {}): MessageRow =>
	({
		id: new RecordId('message', id),
		channel_id: new RecordId('channel', 'a'),
		sender_id: 'did:syr:maren',
		content: id,
		created_at: new Date(at),
		updated_at: new Date(at),
		...extra
	}) as MessageRow;
const ids = (page: SearchPage) => page.rows.map((r) => String(r.id.id));

/** What the repository promises: each channel's rows in the stretch, in order, `limit` at most. */
const reader =
	(channels: MessageRow[][], forwards: boolean, reads: Stretch[] = []) =>
	async (stretch: Stretch) => {
		reads.push(stretch);
		const { after, end, limit } = stretch;
		const at = after.at.getTime();
		const sign = forwards ? 1 : -1;
		const key = (r: MessageRow) => `message:${r.id.id}`;
		return channels.map((rows) =>
			rows
				.filter((r) => {
					const t = r.created_at.getTime();
					const inside = forwards ? t >= at && t < end.getTime() : t <= at && t > end.getTime();
					const past =
						!after.id || t !== at || (forwards ? key(r) > after.id : key(r) < after.id);
					return inside && past;
				})
				.sort(
					(a, b) =>
						sign *
						(a.created_at.getTime() - b.created_at.getTime() || (key(a) < key(b) ? -1 : 1))
				)
				.slice(0, limit)
		);
	};

describe('pages of results', () => {
	// Busy and quiet times, and several messages in the same moment.
	const channels = [0, 1, 2].map((c) =>
		Array.from({ length: 40 }, (_, i) =>
			row(`${c}n${String(i).padStart(2, '0')}`, START + Math.floor(i / 4) ** 3 * HOUR * (c ? 1 : 5))
		)
	);
	const all = channels.flat();
	const last = Math.max(...all.map((r) => r.created_at.getTime()));

	for (const order of ['newest', 'oldest'] as const) {
		it(`give every match once, ${order} first`, async () => {
			const sign = order === 'oldest' ? 1 : -1;
			const expected = [...all]
				.sort(
					(a, b) =>
						sign *
						(a.created_at.getTime() - b.created_at.getTime() ||
							(String(a.id.id) < String(b.id.id) ? -1 : 1))
				)
				.map((r) => String(r.id.id));
			const got: string[] = [];
			let cursor: string | undefined;
			for (let i = 0; i < 50; i++) {
				const page = await searchPage({
					read: reader(channels, order === 'oldest'),
					matches: () => true,
					first: new Date(START),
					last: new Date(last),
					order,
					after: cursor ? cursorToPlace(cursor)! : undefined,
					limit: 7
				});
				got.push(...ids(page));
				if (!page.next) break;
				expect(page.rows).toHaveLength(7);
				cursor = placeToCursor(page.next);
			}
			expect(got).toEqual(expected);
		});
	}

	it('go on past rows that turn out not to match', async () => {
		const page = await searchPage({
			read: reader(channels, false),
			matches: (r) => String(r.id.id).endsWith('00'),
			first: new Date(START),
			last: new Date(last),
			order: 'newest',
			limit: 2
		});
		expect(ids(page)).toEqual(['2n00', '1n00']);
		expect(page.next).toBeDefined();
	});

	it('stop early only when asked to, and say where', async () => {
		const slow = (reads: Stretch[]) => async (stretch: Stretch) => {
			await new Promise((resolve) => setTimeout(resolve, 260));
			return reader([[row('old', START)]], false, reads)(stretch);
		};
		const search = (partial: boolean, reads: Stretch[], after?: string) =>
			searchPage({
				read: slow(reads),
				matches: () => true,
				first: new Date(START),
				last: new Date(START + 60 * 24 * HOUR),
				order: 'newest',
				after: after ? cursorToPlace(after)! : undefined,
				limit: 5,
				partial
			});
		const part = await search(true, []);
		expect(part.rows).toEqual([]);
		expect(part.next).toBeDefined();
		const reads: Stretch[] = [];
		await search(true, reads, placeToCursor(part.next!));
		expect(reads[0].after).toEqual(part.next);
	}, 20_000);

	it('refuse cursors that nobody handed out', () => {
		expect(cursorToPlace('x')).toBeNull();
		expect(cursorToPlace("1_message:a' OR true")).toBeNull();
		expect(cursorToPlace('5_')).toEqual({ at: new Date(5), id: undefined });
	});
});

describe('what a message has in it', () => {
	const file = (mime_type: string) => ({ url: 'u', filename: 'f', mime_type, size: 1 });
	const kinds = (extra: Partial<MessageRow>) => contentKinds(row('x', START, extra));
	it('follows its text, files, embeds and poll', () => {
		expect(kinds({ content: 'hello' })).toEqual([]);
		expect(kinds({ content: 'see https://a.example/b' })).toEqual(['link']);
		expect(kinds({ attachments: [file('image/png'), file('text/plain')] })).toEqual([
			'image',
			'file'
		]);
		expect(kinds({ attachments: [file('video/mp4'), file('audio/ogg')] })).toEqual([
			'video',
			'audio',
			'file'
		]);
		expect(kinds({ embeds: [{ url: 'https://a.example' }] as MessageRow['embeds'] })).toEqual([
			'link',
			'embed'
		]);
		expect(kinds({ poll: { question: 'Tea?' } as MessageRow['poll'] })).toEqual(['poll']);
	});
});

describe('marking messages from before 1.4', () => {
	it('goes through all of them once, and tells bots from people', async () => {
		const rows = Array.from({ length: 120 }, (_, i) =>
			row(String(i).padStart(3, '0'), START, {
				sender_id: ['did:syr:maren', 'did:syr:bot', 'webhook:x'][i % 3],
				content: i === 4 ? 'https://a.example' : 'text',
				...(i === 5 ? { encrypted: {} as MessageRow['encrypted'], content: 'https://a.b' } : {})
			})
		);
		const marked = new Map<string, Pick<MessageRow, 'kinds' | 'from_bot'>>();
		const isBot = vi.fn(async (did: string) => did === 'did:syr:bot');
		const repository = {
			findUnmarked: async (after: RecordId | undefined, limit: number) =>
				rows.filter((r) => !after || String(r.id.id) > String(after.id)).slice(0, limit),
			mark: async (marks: Pick<MessageRow, 'id' | 'kinds' | 'from_bot'>[]) => {
				for (const { id, ...mark } of marks) marked.set(String(id.id), mark);
			}
		};
		const service = new MessageMarksService(
			repository as unknown as MessageRepository,
			{ isBot } as unknown as DmRequestService
		);
		service.onApplicationBootstrap();
		await vi.waitFor(() => expect(marked.size).toBe(120), 5000);
		expect(marked.get('004')).toEqual({ kinds: ['link'], from_bot: true });
		expect(marked.get('005')).toEqual({ kinds: [], from_bot: true });
		expect(marked.get('000')).toEqual({ kinds: [], from_bot: false });
		expect(isBot).toHaveBeenCalledTimes(2);
	});
});
