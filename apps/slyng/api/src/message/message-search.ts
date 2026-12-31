import { ContentKindSchema, stringToRecordId, type ContentKind, type Embed, type MessageOrder } from '@slyng/types';
import { parseDate, parseIntOr } from '../common/pagination';
import type { MessageSearchDto } from '../dto';
import type { MessageRow } from './message.repository';
import type { MessageSearch } from './message.service';

const listOf = (text?: string) =>
	text
		?.split(',')
		.map((part) => part.trim())
		.filter(Boolean);
const isOn = (text?: string) => text === 'true' || text === '1';

/** What an address asks for. Several people, channels or kinds are separated by commas. */
export function toMessageSearch(query: MessageSearchDto): MessageSearch {
	return {
		q: query.q?.trim(),
		senders: listOf(query.sender_id),
		channels: listOf(query.channel_id),
		mentions: listOf(query.mentions),
		has: listOf(query.has?.toLowerCase())?.filter((kind) => ContentKindSchema.safeParse(kind).success) as
			| ContentKind[]
			| undefined,
		author: query.author,
		pinned: isOn(query.pinned),
		since: parseDate(query.since),
		until: parseDate(query.until),
		order: query.order,
		cursor: query.cursor,
		limit: parseIntOr(query.limit, 25),
		offset: parseIntOr(query.offset, 0),
		partial: isOn(query.partial)
	};
}

const URL_RE = /https?:\/\/\S+/i;

/** What a message has in it. Encrypted ones say nothing. */
export function contentKinds(
	row: Pick<MessageRow, 'content' | 'encrypted' | 'attachments' | 'embeds' | 'poll'>
): ContentKind[] {
	if (row.encrypted) return [];
	const files = row.attachments ?? [];
	const embeds: Embed[] = row.embeds ?? [];
	const some = (type: string) => files.some((file) => file.mime_type?.startsWith(`${type}/`));
	const has: Record<ContentKind, boolean> = {
		link: embeds.length > 0 || URL_RE.test(row.content ?? ''),
		image: some('image'),
		video: some('video'),
		audio: some('audio'),
		file: files.length > 0,
		embed: embeds.length > 0,
		poll: !!row.poll
	};
	return (Object.keys(has) as ContentKind[]).filter((kind) => has[kind]);
}

// ── Pages ───────────────────────────────────────────────────────────────────
//
// SurrealDB can't look up parts of words fast enough (see `searchChannel`), so
// a search reads messages in order of time, one stretch after another, until
// the page is full. Stretches get longer while there is little to read and
// shorter when there is a lot, so none of them takes long.

/** How far a search has got: past this message, or up to this moment if there is no id. */
export interface Place {
	at: Date;
	id?: string;
}

export const placeToCursor = ({ at, id = '' }: Place): string => `${at.getTime()}_${id}`;

export function cursorToPlace(cursor: string): Place | null {
	const [, at, id] = /^(\d{1,15})_((?:message:[\w-]+)?)$/.exec(cursor) ?? [];
	return at ? { at: new Date(Number(at)), id: id || undefined } : null;
}

/** One stretch of time to read. */
export interface Stretch {
	after: Place;
	/** The far end, which belongs to the next stretch. */
	end: Date;
	limit: number;
}

export interface SearchPage {
	rows: MessageRow[];
	/** Where to go on, unless that was everything. */
	next?: Place;
}

const DAY = 24 * 3600_000;
/** When to stop if the caller can go on later. */
const PAGE_MS = 500;

const placeOf = (row: MessageRow): Required<Place> => ({
	at: row.created_at,
	id: stringToRecordId.encode(row.id)
});

export async function searchPage({
	read,
	matches,
	first,
	last,
	order,
	after,
	limit,
	partial
}: {
	/** Each channel's matches in this stretch, in order, at most `limit` of each. */
	read: (stretch: Stretch) => Promise<MessageRow[][]>;
	/** For what the database can't tell about a message yet. */
	matches: (row: MessageRow) => boolean | Promise<boolean>;
	/** Nothing is before or after these. */
	first: Date;
	last: Date;
	order: MessageOrder;
	after?: Place;
	limit: number;
	/** Stop when it takes long, even if the page isn't full. */
	partial?: boolean;
}): Promise<SearchPage> {
	const forwards = order === 'oldest';
	const compare = (a: Place, b: Place) => {
		const [x, y] = [a.id ?? '', b.id ?? ''];
		const diff = a.at.getTime() - b.at.getTime() || (x < y ? -1 : x > y ? 1 : 0);
		return forwards ? diff : -diff;
	};
	// A stretch leaves out its far end, so the very last one ends just after.
	const finish = forwards ? last.getTime() + 1 : first.getTime() - 1;
	let place: Place = after ?? { at: forwards ? first : last };
	let span = DAY;
	/** What one stretch should take. */
	const aim = partial ? 150 : 600;
	const rows: MessageRow[] = [];
	const started = Date.now();

	while (forwards ? place.at.getTime() < finish : place.at.getTime() > finish) {
		const from = place.at.getTime();
		const end = new Date(
			forwards ? Math.min(from + span, finish) : Math.max(from - span, finish)
		);
		const readingSince = Date.now();
		const lists = await read({ after: place, end, limit: limit + 1 });
		const took = Date.now() - readingSince;

		// A channel that filled its share may have more, so go no further than that.
		const cut = lists
			.filter((list) => list.length > limit)
			.map((list) => placeOf(list[list.length - 1]))
			.sort(compare)[0];
		const sorted = lists
			.flat()
			.map((row) => ({ row, place: placeOf(row) }))
			.filter((hit) => !cut || compare(hit.place, cut) <= 0)
			.sort((a, b) => compare(a.place, b.place));
		for (const hit of sorted) {
			if (!(await matches(hit.row))) continue;
			// There is one more, so it's worth asking for the next page.
			if (rows.length === limit) return { rows, next: placeOf(rows[limit - 1]) };
			rows.push(hit.row);
		}
		place = cut ?? { at: end };
		// Never under a day: with the database busy, shorter ones only add to the work.
		if (!cut) span = Math.max(span * Math.min(aim / Math.max(took, 1), 4), DAY);
		if (partial && Date.now() - started > PAGE_MS) {
			return { rows, ...(place.at.getTime() === finish ? {} : { next: place }) };
		}
	}
	return { rows };
}
