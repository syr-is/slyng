import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createOwnedRecordId, mentionLink, WsOp, type FeedUpdate } from '@slyng/types';
import type { DbService } from '../db/db.service';
import { FeedService, fromCursor, toCursor } from './feed.service';
import { PostRepository, type PostMentionRow, type PostRow } from './idp-post.repository';
import { PostService } from './post.service';

const MAREN = 'did:syr:maren';
const TEO = 'did:syr:teo';
const IVO = 'did:syr:ivo';
const SITE = 'https://slyng.test';
const at = (did: string) => mentionLink('Someone', did, SITE);

function setup() {
	const posts = new Map<string, PostRow>();
	const mentions: PostMentionRow[] = [];
	const blocked = new Set<string>();
	const ignored = new Set<string>();
	const people = new Set([MAREN, TEO, IVO]);
	const sent: { to: string; op: number }[] = [];
	const news: FeedUpdate[] = [];
	const key = (did: string, id: string) => `${did}/${id}`;
	const merge = (did: string, id: string, data: Partial<PostRow>) => {
		const row = { ...(posts.get(key(did, id)) as PostRow), ...data };
		posts.set(key(did, id), row);
		return row;
	};
	const postRepo = {
		createWithCompositeId: async (did: string, data: Partial<PostRow>) => {
			const id = `p${posts.size}`;
			const row = { ...data, id: createOwnedRecordId('post', did, id) } as PostRow;
			posts.set(key(did, id), row);
			return row;
		},
		findByComposite: async (did: string, id: string) => posts.get(key(did, id)) ?? null,
		mergeByComposite: async (did: string, id: string, data: object) => merge(did, id, data),
		mergeWithUnset: async (did: string, id: string, data: object) => merge(did, id, data),
		deleteByComposite: async (did: string, id: string) => void posts.delete(key(did, id)),
		counted: async (rows: PostRow[]) => rows.map((row) => ({ row, comments: 0, reactions: 0, liked: false })),
		findVisible: vi.fn(async (_: { limit: number; without: string[] }) =>
			[...posts.values()].map((row) => ({ row, comments: 0, reactions: 0, liked: false })).slice(0, _.limit)
		)
	};
	const mentionRepo = {
		findMany: async ({ post_id }: { post_id: string }) =>
			mentions.filter((m) => m.post_id === post_id),
		merge: async (id: unknown, data: object) =>
			Object.assign(mentions.find((m) => m.id === id) as object, data),
		add: async (did: string, post_did: string, post_id: string) => {
			const row = { id: Symbol(), did, post_did, post_id, created_at: new Date() };
			mentions.push(row as unknown as PostMentionRow);
			return row;
		},
		deleteWhere: async ({ post_id }: { post_id: string }) => {
			mentions.splice(0, mentions.length, ...mentions.filter((m) => m.post_id !== post_id));
		}
	};
	const gateway = {
		broadcastProfileUpdate: () => {},
		emitToUser: (to: string, { op }: { op: number }) => sent.push({ to, op }),
		emitToEveryone: ({ d }: { d: FeedUpdate }) => news.push(d)
	};
	const config = { get: () => SITE };
	const audit = { record: async () => {} };
	const feed = new FeedService(
		config as never,
		postRepo as never,
		mentionRepo as never,
		{ findByFollower: async () => [] } as never,
		{ eitherWay: async () => [...blocked] } as never,
		{
			findOne: async ({ user_id }: { user_id: string }) => (ignored.has(user_id) ? {} : null),
			findMany: async () => [...ignored].map((ignored_id) => ({ ignored_id }))
		} as never,
		{ findOne: async ({ did }: { did: string }) => (people.has(did) ? { did } : null) } as never,
		{ current: (did: string) => did } as never,
		audit as never,
		gateway as never
	);
	const service = new PostService(
		config as never,
		{} as never,
		postRepo as never,
		{ signContent: async () => Promise.reject(new Error('no key')) } as never,
		audit as never,
		{} as never,
		feed,
		gateway as never
	);
	const pushed: string[] = [];
	feed.mentioned.subscribe(({ did }) => pushed.push(did));
	const write = (content: string, more: object = {}) =>
		service.create(MAREN, {
			type: 'blog',
			content_type: 'markdown',
			content,
			visibility: 'public',
			status: 'completed',
			...more
		});
	const settle = () => new Promise((done) => setTimeout(done, 5));
	return { feed, service, write, settle, posts, postRepo, blocked, ignored, sent, news, pushed };
}

describe('the feed', () => {
	let t: ReturnType<typeof setup>;
	beforeEach(() => void (t = setup()));

	it('says nothing of drafts and private posts', async () => {
		await t.write(`#secret ${at(TEO)}`, { visibility: 'private' });
		await t.write(`#secret ${at(TEO)}`, { visibility: 'unlisted' });
		const draft = await t.write(`#secret ${at(TEO)}`, { status: 'draft' });
		await t.service.update(MAREN, draft.local_id, { content: `#still ${at(TEO)}` });
		await t.settle();
		expect(t.news).toEqual([]);
		expect(t.sent).toEqual([]);
		await expect(t.feed.one(TEO, MAREN, draft.local_id)).rejects.toThrow('not found');
	});

	it('takes a post away when it becomes private, or an admin hides it', async () => {
		const post = await t.write('#Sea');
		await t.service.update(MAREN, post.local_id, { visibility: 'private', content: '#plans' });
		await t.service.update(MAREN, post.local_id, { visibility: 'public' });
		await t.feed.setHidden(IVO, MAREN, post.local_id, true);
		await t.service.update(MAREN, post.local_id, { content: '#more' });
		await t.feed.setHidden(IVO, MAREN, post.local_id, false);
		// Never the hashtags it got while it was private or hidden.
		expect(t.news.map(({ kind, tags }) => [kind, ...tags])).toEqual([
			['new', 'sea'],
			['gone', 'sea'],
			['new', 'plans'],
			['gone', 'plans'],
			['new', 'more']
		]);
	});

	it('does not let an admin hide, or find out about, a private post', async () => {
		const post = await t.write('x', { visibility: 'private' });
		await expect(t.feed.setHidden(IVO, MAREN, post.local_id, true)).rejects.toThrow('not found');
	});

	it('keeps the hashtags right when a post is edited', async () => {
		const post = await t.write('#one #Two `#code`');
		const tags = () => t.posts.get(`${MAREN}/${post.local_id}`)?.tags;
		expect(tags()).toEqual(['one', 'two']);
		await t.service.update(MAREN, post.local_id, { content: '#two', title: 'A #title' });
		expect(tags()).toEqual(['title', 'two']);
		expect(t.news.at(-1)).toMatchObject({ kind: 'changed', tags: ['one', 'two', 'title'] });
	});

	it('tells someone once that they were mentioned', async () => {
		const post = await t.write(`${at(TEO)} ${at(TEO)} ${at(MAREN)} ${at('did:syr:elsewhere')}`);
		await t.settle();
		await t.service.update(MAREN, post.local_id, { content: 'nobody' });
		await t.settle();
		await t.service.update(MAREN, post.local_id, { content: `${at(TEO)} ${at(IVO)}` });
		await t.settle();
		expect(t.sent.filter((s) => s.op === WsOp.POST_MENTION).map((s) => s.to)).toEqual([TEO, IVO]);
		expect(t.pushed).toEqual([TEO, IVO]);
	});

	it('mentions nobody across a block or an ignore', async () => {
		t.blocked.add(TEO);
		t.ignored.add(IVO);
		await t.write(`${at(TEO)} ${at(IVO)}`);
		await t.settle();
		expect(t.sent).toEqual([]);
		expect(t.pushed).toEqual([]);
	});

	it('leaves out who is blocked or ignored, and gives an address for the next page', async () => {
		for (let i = 0; i < 3; i++) await t.write(`${i}`);
		t.blocked.add(TEO);
		t.ignored.add(IVO);
		const page = await t.feed.explore(MAREN, undefined, 2);
		expect(page.items).toHaveLength(2);
		expect(fromCursor(page.next as string)?.id).toBe(page.items[1].local_id);
		expect(t.postRepo.findVisible.mock.calls[0][0].without).toEqual([TEO, IVO]);
		expect((await t.feed.explore(MAREN, undefined, 3)).next).toBeNull();
	});
});

it('reads back its own cursors, and refuses others', () => {
	const now = new Date();
	expect(fromCursor(toCursor(now, 'abc'))).toEqual({ at: now, id: 'abc' });
	expect(fromCursor()).toBeNull();
	for (const bad of ['x', 'e30', toCursor('never', 'a')]) {
		expect(() => fromCursor(bad)).toThrow();
	}
});

it('only ever asks for posts that anyone may see', async () => {
	const query = vi.fn(async (_sql: string) => []);
	const repo = new PostRepository({ getDb: () => ({ query }) } as unknown as DbService);
	await repo.findVisible({ limit: 5, authors: [MAREN], tag: 'x' });
	await repo.findPublicByDid(MAREN);
	await repo.findTagsSince(new Date(), []);
	await repo.findActive(new Date(), [], 5);
	expect(query).toHaveBeenCalledTimes(4);
	for (const [sql] of query.mock.calls) {
		const all = sql.match(/FROM post\b/g)?.length;
		expect(
			sql.match(/visibility = 'public' AND status = 'completed' AND hidden != true/g)?.length
		).toBe(all);
	}
});
