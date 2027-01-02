import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WsOp, type FeedPost } from '@slyng/types';
import type { FeedItem } from '../feed.svelte';
import { compareTop, inOrder, type Source } from '../feed-order';

const handlers = new Map<number, ((d: unknown) => void)[]>();
const emit = (op: number, d: unknown = {}) => handlers.get(op)?.forEach((h) => h(d));
vi.mock('../ws.svelte', () => ({
	onWsEvent: (op: number, h: (d: unknown) => void) => {
		handlers.set(op, [...(handlers.get(op) ?? []), h]);
		return () => handlers.set(op, (handlers.get(op) ?? []).filter((other) => other !== h));
	}
}));
const idpJson = vi.fn();
vi.mock('../../idp-fetch', () => ({ idpJson, RequestError: class extends Error {} }));
vi.mock('../../upload/idp-upload', () => ({
	isLocalIdentity: async (url: string) => url === HERE
}));
vi.mock('../../upload/interactions', () => ({ toggleReaction: vi.fn() }));
vi.mock('../auth.svelte', () => ({ getAuth: () => ({ identity: { did: 'me' } }) }));
vi.mock('../relations.svelte', () => ({
	getRelations: () => ({ isBlocked: () => false, isIgnored: () => false })
}));
vi.mock('../follows.svelte', () => ({
	listFollowing: async () => [
		{ followed_did: 'ann', followed_provider_url: HERE },
		{ followed_did: 'far', followed_provider_url: 'https://far.test' }
	]
}));
const fetchPostPage = vi.fn();
vi.mock('../posts.svelte', () => ({ fetchPostPage }));
vi.mock('../profiles.svelte', () => ({ watchProfiles: () => {} }));

const HERE = 'https://here.test';
const { FeedList } = await import('../feed.svelte');

const START = Date.parse('2026-12-01T00:00:00Z');
const post = (did: string, minute: number): FeedItem => ({
	did,
	local_id: `${did}${minute}`,
	instance_url: HERE,
	type: 'blog',
	visibility: 'public',
	status: 'completed',
	content: '',
	tags: [],
	comment_count: 0,
	reaction_count: 0,
	created_at: new Date(START + minute * 60_000).toISOString(),
	updated_at: ''
});
const source = (did: string, minutes: number[], done = false): Source<FeedItem> => ({
	items: minutes.map((m) => post(did, m)),
	done
});
const ids = (items: { local_id: string }[]) => items.map((i) => i.local_id);

describe('putting places in order', () => {
	it('holds back what is older than where another place was loaded to', () => {
		const list = inOrder([source('a', [90, 80, 70]), source('b', [85, 20])], 10);
		expect(ids(list.shown)).toEqual(['a90', 'b85', 'a80', 'a70']);
		expect(list).toMatchObject({ more: true, behind: [0] });
	});

	it('goes on to the end once every place is done', () => {
		const list = inOrder([source('a', [90, 70], true), source('b', [85, 20], true)], 10);
		expect(ids(list.shown)).toEqual(['a90', 'b85', 'a70', 'b20']);
		expect(list).toMatchObject({ more: false, behind: [] });
	});

	it('shows nothing before every place was asked, and nothing twice', () => {
		expect(inOrder([source('a', [90]), source('b', [])], 10)).toMatchObject({
			shown: [],
			behind: [1]
		});
		const twice = inOrder([source('a', [90], true), source('a', [90], true)], 10);
		expect(ids(twice.shown)).toEqual(['a90']);
	});
});

it('tells new posts from deleted ones and from those further down', () => {
	const known = source('a', [50, 40, 30, 20]).items;
	const { fresh, kept } = compareTop(known, source('a', [60, 50, 30]));
	expect(ids(fresh)).toEqual(['a60']);
	expect(ids(kept)).toEqual(['a50', 'a30', 'a20']);
});

describe('the home feed', () => {
	let site: FeedItem[];
	let far: FeedItem[];
	beforeEach(() => {
		handlers.clear();
		site = Array.from({ length: 30 }, (_, i) => post('ann', 1000 - i * 10));
		far = Array.from({ length: 30 }, (_, i) => post('far', 995 - i));
		idpJson.mockImplementation(async (path: string) => {
			if (path.startsWith('/public/reactions')) return { data: [] };
			const one = path.match(/^\/feed\/posts\/\w+\/(\w+)/);
			if (one) return site.find((p) => p.local_id === one[1]) as FeedPost;
			const from = Number(new URLSearchParams(path.split('?')[1]).get('cursor') ?? 0);
			const next = from + 20 < site.length ? String(from + 20) : null;
			return { items: site.slice(from, from + 20), next };
		});
		fetchPostPage.mockImplementation(
			async (_did: string, _url: string, { limit, offset }: { limit: number; offset: number }) => ({
				posts: far.slice(offset, offset + limit),
				total: far.length
			})
		);
	});

	const settled = async (list: InstanceType<typeof FeedList>) => {
		list.open();
		await vi.waitFor(() => expect(list.loading).toBe(false));
		return list;
	};

	it('never shows an older post above what loading more brings', async () => {
		const list = await settled(new FeedList({ kind: 'home' }));
		for (let before: string[] = []; ; await list.loadMore()) {
			const now = ids(list.items);
			expect(now.slice(0, before.length)).toEqual(before);
			before = now;
			if (!list.more) break;
		}
		const times = list.items.map((i) => Date.parse(i.created_at));
		expect(times).toEqual([...times].sort((a, b) => b - a));
		expect(list.items).toHaveLength(60);
		list.close();
	});

	it('keeps new posts waiting, and shows your own and deletions at once', async () => {
		const list = await settled(new FeedList({ kind: 'home' }));
		const first = list.items[0].local_id;
		site = [post('ann', 2000), ...site];
		emit(WsOp.FEED_UPDATE, { did: 'ann', local_id: 'ann2000', kind: 'new', tags: [] });
		await vi.waitFor(() => expect(list.waiting).toBe(1), 3000);
		expect(list.items[0].local_id).toBe(first);

		site = [post('me', 2001), ...site];
		emit(WsOp.FEED_UPDATE, { did: 'me', local_id: 'me2001', kind: 'new', tags: [] });
		await vi.waitFor(() => expect(list.items[0].local_id).toBe('me2001'));
		expect(list.waiting).toBe(1);

		list.showNew();
		expect(ids(list.items).slice(0, 3)).toEqual(['me2001', 'ann2000', first]);
		emit(WsOp.FEED_UPDATE, { did: 'ann', local_id: 'ann2000', kind: 'gone', tags: [] });
		expect(ids(list.items).slice(0, 2)).toEqual(['me2001', first]);
		list.close();
	});

	it('goes on without a site that is down', async () => {
		fetchPostPage.mockRejectedValue(new Error('down'));
		const list = await settled(new FeedList({ kind: 'home' }));
		expect(list.items).toHaveLength(20);
		expect(list.items.every((i) => i.did === 'ann')).toBe(true);
		list.close();
	});
});
