/** Posts of several places as one list, newest first. */

interface Dated {
	did: string;
	local_id: string;
	created_at: string;
}

/** What is loaded of one place so far, newest first. */
export interface Source<T extends Dated> {
	items: T[];
	/** There is nothing older to load. */
	done: boolean;
}

export const postKey = (post: Pick<Dated, 'did' | 'local_id'>) => `${post.did}/${post.local_id}`;

export const newestFirst = (a: Dated, b: Dated): number =>
	Date.parse(b.created_at) - Date.parse(a.created_at) ||
	(a.local_id < b.local_id ? 1 : a.local_id > b.local_id ? -1 : 0);

/**
 * The first `limit` posts. One that is older than where a place was loaded to is
 * held back: what comes next from there may belong above it. `behind` are the
 * places to load more of before the list can go on.
 */
export function inOrder<T extends Dated>(
	sources: Source<T>[],
	limit: number
): { shown: T[]; more: boolean; behind: number[] } {
	const reached = sources.map(({ items, done }) =>
		done ? -Infinity : items.length ? Math.min(...items.map((i) => Date.parse(i.created_at))) : Infinity
	);
	const horizon = Math.max(-Infinity, ...reached);
	const all = new Map<string, T>();
	for (const { items } of sources) {
		for (const item of items) if (!all.has(postKey(item))) all.set(postKey(item), item);
	}
	const sorted = [...all.values()].sort(newestFirst);
	const safe = sorted.filter((item) => Date.parse(item.created_at) >= horizon);
	return {
		shown: safe.slice(0, limit),
		more: sorted.length > Math.min(safe.length, limit) || sources.some((s) => !s.done),
		behind: horizon === -Infinity ? [] : reached.flatMap((at, i) => (at === horizon ? [i] : []))
	};
}

/**
 * What a fresh look at the top of a place says about what was loaded before.
 * `fresh` are posts that weren't there, `kept` the others as they are now,
 * without those that are gone.
 */
export function compareTop<T extends Dated>(
	known: T[],
	top: Source<T>
): { fresh: T[]; kept: T[] } {
	const now = new Map(top.items.map((item) => [postKey(item), item]));
	const had = new Set(known.map(postKey));
	const oldest = top.done ? -Infinity : Math.min(...top.items.map((i) => Date.parse(i.created_at)));
	return {
		fresh: top.items.filter((item) => !had.has(postKey(item))),
		kept: known.flatMap(
			(item) => now.get(postKey(item)) ?? (Date.parse(item.created_at) > oldest ? [] : [item])
		)
	};
}
