import { beforeEach, describe, expect, it } from 'vitest';
import { RecordId } from 'surrealdb';
import type { StoryAudience } from '@slyng/types';
import { FakeRelations } from '../relation/relations.fakes';
import type { LibraryUploadRow } from './idp-content.repository';
import { IdpPublicService } from './idp-public.service';
import { StoryService } from './story.service';

const AUTHOR = 'did:syr:author';
const PEOPLE = {
	stranger: 'did:syr:stranger',
	follower: 'did:syr:follower',
	friend: 'did:syr:friend',
	close: 'did:syr:close',
	blocked: 'did:syr:blocked',
	blocker: 'did:syr:blocker',
	former: 'did:syr:former'
};
const ALL: StoryAudience[] = ['public', 'followers', 'friends', 'close_friends'];
const SEES: Record<keyof typeof PEOPLE, StoryAudience[]> = {
	stranger: ['public'],
	follower: ['public', 'followers'],
	friend: ['public', 'friends'],
	close: ['public', 'friends', 'close_friends'],
	blocked: [],
	blocker: [],
	former: ['public']
};

let fake: FakeRelations;
let rows: LibraryUploadRow[];
let stories: StoryService;

beforeEach(async () => {
	fake = new FakeRelations();
	rows = [];
	for (const who of ['friend', 'close', 'blocked', 'blocker'] as const) {
		fake.befriend(AUTHOR, PEOPLE[who]);
	}
	// Left over on purpose: none of these may count by themselves.
	for (const who of ['close', 'blocked', 'blocker', 'former'] as const) {
		fake.close.add(`${AUTHOR} ${PEOPLE[who]}`);
	}
	fake.followed.add(`${PEOPLE.follower} ${AUTHOR}`).add(`${PEOPLE.blocked} ${AUTHOR}`);
	fake.blocks.add(`${AUTHOR} ${PEOPLE.blocked}`).add(`${PEOPLE.blocker} ${AUTHOR}`);

	const byId = (id: string) => rows.find((r) => r.id.id === id || (r.id.id as { id: string }).id === id)!;
	const uploads = {
		createWithCompositeId: async (did: string, data: object) => {
			const id = new RecordId('library_upload', { created_by: did, id: `s${rows.length}` });
			rows.push({ ...data, id } as LibraryUploadRow);
			return rows[rows.length - 1];
		},
		findByComposite: async (_: string, id: string) => byId(id),
		mergeByComposite: async (_: string, id: string, data: object) => Object.assign(byId(id), data),
		deleteByComposite: async (_: string, id: string) => void rows.splice(rows.indexOf(byId(id)), 1),
		findAllStoriesByDid: async () => rows,
		findActiveStoriesOf: async (dids: string[]) =>
			rows.filter((r) => dids.includes((r.id.id as { created_by: string }).created_by))
	};
	const publicService = new IdpPublicService(
		{ get: () => 'https://here' } as never,
		...([] as unknown as [never, never, never, never, never, never, never, never, never])
	);
	stories = new StoryService(
		{
			buildUrl: (key: string) => `https://files/${key}`,
			presignPut: async (key: string) => `https://files/${key}?put`,
			presignGet: async (key: string, seconds: number) => `https://files/${key}?get=${seconds}`,
			headObject: async () => ({ ContentLength: 5 }),
			deleteObject: async () => {}
		} as never,
		uploads as never,
		{ findOrCreate: async (_: string, name: string) => ({ id: new RecordId('folder', name) }) } as never,
		{ record: async () => {} } as never,
		{ assertFileSize: async () => {} } as never,
		publicService,
		fake.friendshipRepo as never,
		fake.closeRepo as never,
		fake.blockRepo as never,
		fake.followRepo as never,
		fake.gateway as never
	);
	for (const audience of [undefined, 'followers', 'friends', 'close_friends'] as const) await publish(audience);
});

async function publish(audience?: StoryAudience) {
	const body = { filename: 'a.png', mime_type: 'image/png', size: 5, audience };
	const made = await stories.presign(AUTHOR, body);
	await stories.complete(AUTHOR, made.local_id, {});
	return made;
}

describe('who sees which story', () => {
	it.each(Object.keys(PEOPLE) as (keyof typeof PEOPLE)[])('%s', async (who) => {
		const { slides } = await stories.visibleOf(PEOPLE[who], AUTHOR);
		expect(slides.map((s) => s.audience)).toEqual(SEES[who]);

		const feed = await stories.visibleFeed(PEOPLE[who]);
		const inFeed = ['stranger', 'former'].includes(who) ? [] : SEES[who];
		expect(feed.flatMap((p) => p.slides.map((s) => s.audience))).toEqual(inFeed);
		expect(feed.some((p) => p.for_close_friends)).toBe(who === 'close');
	});

	it('the author, all of them', async () => {
		const [mine] = await stories.visibleFeed(AUTHOR);
		expect(mine.slides.map((s) => s.audience)).toEqual(ALL);
		expect((await stories.listOwn(AUTHOR)).map((s) => s.audience)).toEqual(ALL);
	});

	it('nobody else, if it says something unknown or was private before', async () => {
		rows = rows.slice(0, 1);
		Object.assign(rows[0], { audience: 'nonsense' });
		expect((await stories.visibleOf(PEOPLE.close, AUTHOR)).slides).toEqual([]);
		Object.assign(rows[0], { audience: undefined, is_public: false });
		expect((await stories.visibleOf(PEOPLE.close, AUTHOR)).slides).toEqual([]);
	});
});

describe('the file of a story', () => {
	it('has no lasting address unless it is public', async () => {
		const [open, ...restricted] = rows;
		expect(open).toMatchObject({ is_public: true, url: expect.stringContaining('/public/') });
		for (const row of restricted) {
			expect(row.key).not.toContain('/public/');
			expect([row.is_public, row.url]).toEqual([false, undefined]);
		}
		const { slides } = await stories.visibleOf(PEOPLE.close, AUTHOR);
		expect(slides.map((s) => s.url.includes('?get=600'))).toEqual([false, true, true]);
		expect(slides.map((s) => !!s.expires_at)).toEqual([false, true, true]);
		expect((await publish('friends')).final_url).toBe('');
	});
});

it('tells only those who may see it', async () => {
	const heard = async (audience: StoryAudience) => {
		fake.sent.length = 0;
		const { local_id } = await publish(audience);
		const published = fake.sent.map((e) => e.to);
		fake.sent.length = 0;
		await stories.remove(AUTHOR, local_id);
		expect(fake.sent.map((e) => e.to)).toEqual(published);
		return published;
	};
	expect(await heard('public')).toEqual(['*']);
	// A block ends the friendship, which these leftovers stand against.
	fake.followed.delete(`${PEOPLE.blocked} ${AUTHOR}`);
	expect(await heard('followers')).toEqual([AUTHOR, PEOPLE.follower]);
	fake.friends.delete(FakeRelations.pair(AUTHOR, PEOPLE.blocked));
	fake.friends.delete(FakeRelations.pair(AUTHOR, PEOPLE.blocker));
	expect(await heard('friends')).toEqual([AUTHOR, PEOPLE.friend, PEOPLE.close]);
	expect(await heard('close_friends')).toEqual([AUTHOR, PEOPLE.close]);
});
