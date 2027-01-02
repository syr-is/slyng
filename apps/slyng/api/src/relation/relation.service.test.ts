import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WsOp } from '@slyng/types';
import { CommentService } from '../idp/comment.service';
import { FollowService } from '../idp/follow.service';
import { ReactionService } from '../idp/reaction.service';
import { RelationService } from './relation.service';
import { FakeRelations } from './relations.fakes';

vi.mock('@slyng/idp-crypto', () => ({ isValidSyrDid: () => true }));

const ME = 'did:syr:z6MkmeMe';
const OTHER = 'did:syr:z6Mkother';
const THIRD = 'did:syr:z6Mkthird';
const { pair } = FakeRelations;

let fake: FakeRelations;
let relations: RelationService;
beforeEach(() => {
	fake = new FakeRelations();
	relations = new RelationService(
		fake.friendshipRepo as never,
		fake.blockRepo as never,
		{ deleteWhere: async () => {} } as never,
		{ findOne: async () => ({ syr_instance_url: 'https://here' }), instancesOf: async () => ({}) } as never,
		{
			areFriends: async (a: string, b: string) => fake.friends.has(pair(a, b)),
			isBlockedByEither: async (a: string, b: string) => fake.blockRepo.anyBetween(a, [b])
		} as never,
		{ blocked: async () => {} } as never,
		fake.closeRepo as never,
		fake.followRepo as never,
		fake.gateway as never
	);
});
const told = (to: string, op: number) => fake.sent.filter((e) => e.to === to && e.op === op).map((e) => e.d);

describe('close friends', () => {
	it('takes only friends, and tells only whose list it is', async () => {
		await expect(relations.addCloseFriend(ME, OTHER)).rejects.toThrow('Only friends');
		await expect(relations.addCloseFriend(ME, ME)).rejects.toThrow('Only friends');
		fake.befriend(ME, OTHER);
		await relations.addCloseFriend(ME, OTHER);
		expect(await relations.listsFor(ME)).toMatchObject({ close_friends: [OTHER], blocked_by: [] });
		expect(await relations.listsFor(OTHER)).toMatchObject({ close_friends: [] });
		expect(fake.sent.map((e) => e.to)).toEqual([ME]);
	});

	it.each([
		['I', ME, OTHER],
		['they', OTHER, ME]
	])('ends when %s unfriend', async (_, actor, other) => {
		fake.befriend(ME, OTHER);
		fake.followed.add(`${ME} ${OTHER}`);
		await relations.addCloseFriend(ME, OTHER);
		await relations.removeFriend(actor, other);
		expect(fake.close.size).toBe(0);
		expect(told(ME, WsOp.CLOSE_FRIEND_UPDATE)).toContainEqual({ target: OTHER, close: false });
		expect(told(OTHER, WsOp.CLOSE_FRIEND_UPDATE)).toEqual([]);
		// Following is something of its own.
		expect(fake.followed.size).toBe(1);
	});
});

describe('a block', () => {
	it('ends everything between the two, and both hear of it', async () => {
		fake.befriend(ME, OTHER);
		fake.followed.add(`${ME} ${OTHER}`).add(`${OTHER} ${ME}`).add(`${OTHER} ${THIRD}`);
		fake.close.add(`${OTHER} ${ME}`);
		await relations.block(ME, OTHER);
		expect([...fake.followed]).toEqual([`${OTHER} ${THIRD}`]);
		expect([fake.friends.size, fake.close.size]).toEqual([0, 0]);
		expect(told(ME, WsOp.BLOCK_UPDATE)).toHaveLength(1);
		// Older apps would take it for a block of their own.
		expect(told(OTHER, WsOp.BLOCK_UPDATE)).toEqual([]);
		expect(told(OTHER, WsOp.BLOCKED_BY_UPDATE)).toEqual([
			{ by: ME, blocked: true, instance_url: 'https://here' }
		]);
		expect(told(ME, WsOp.FOLLOW_UPDATE)).toEqual([{ target: OTHER, following: false }]);
		expect(told(OTHER, WsOp.FOLLOW_UPDATE)).toEqual([{ target: ME, following: false }]);
		expect(await relations.listsFor(OTHER)).toMatchObject({ blocked_by: [ME] });
		expect(await relations.listsFor(ME)).toMatchObject({ blocked_by: [] });
	});

	it('can only be undone by who did it', async () => {
		await relations.block(ME, OTHER);
		await expect(relations.unblock(OTHER, ME)).rejects.toThrow('Not blocked');
		await relations.unblock(ME, OTHER);
		expect(told(OTHER, WsOp.BLOCKED_BY_UPDATE)).toContainEqual({ by: ME, blocked: false });
	});

	it.each([
		['whoever did it', ME, OTHER],
		['the other', OTHER, ME]
	])('stops %s from friending, following, commenting and reacting', async (_, from, to) => {
		const created: unknown[] = [];
		const audit = { record: async () => {} };
		const made = async (_did: string, data: object) => {
			created.push(data);
			throw new Error('stored');
		};
		const store = {
			createWithCompositeId: made,
			findExisting: async () => null,
			findByFollowerAndFollowed: async () => null
		};
		const blocks = fake.blockRepo as never;
		const follows = new FollowService(
			store as never,
			{ isLocalDid: async () => true, getPublicUrl: () => 'https://here' } as never,
			audit as never,
			blocks
		);
		const comments = new CommentService({} as never, store as never, {} as never, audit as never, blocks);
		const reactions = new ReactionService(store as never, audit as never, blocks);
		const comment = {
			post_did: to,
			post_id: '1',
			ancestor_chain: [] as string[],
			content: 'hi',
			visibility: 'public' as const,
			status: 'completed' as const
		};
		const tries = [
			() => follows.follow(from, { followed_did: to }),
			() => comments.create(from, comment),
			() => comments.create(from, { ...comment, post_did: THIRD, ancestor_chain: [`${to}:7`] }),
			() =>
				reactions.toggle(from, {
					parent_type: 'post',
					parent_did: to,
					parent_id: '1',
					kind: 'unicode',
					value: '👍'
				})
		];
		for (const attempt of tries) await expect(attempt()).rejects.toThrow('stored');
		created.length = 0;

		await relations.block(ME, OTHER);
		for (const attempt of tries) await expect(attempt()).rejects.toMatchObject({ status: 403 });
		await expect(relations.sendFriendRequest(from, to)).rejects.toMatchObject({ status: 403 });
		expect(created).toEqual([]);
	});
});
