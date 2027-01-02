import type { RecordId } from 'surrealdb';

/** What the tests of relations and stories keep in place of a database. */
export class FakeRelations {
	readonly friends = new Set<string>();
	/** `<whose list> <friend>` */
	readonly close = new Set<string>();
	/** `<who did it> <who was blocked>` */
	readonly blocks = new Set<string>();
	/** `<follower> <followed>` */
	readonly followed = new Set<string>();
	readonly sent: { to: string; op: number; d: unknown }[] = [];

	static pair = (a: string, b: string) => [a, b].sort().join(' ');

	befriend(a: string, b: string) {
		this.friends.add(FakeRelations.pair(a, b));
	}

	private cutOff = (a: string, b: string) => this.blocks.has(`${a} ${b}`) || this.blocks.has(`${b} ${a}`);

	readonly friendshipRepo = {
		friendsOf: async (did: string) =>
			[...this.friends].map((p) => p.split(' ')).flatMap(([a, b]) => (a === did ? [b] : b === did ? [a] : [])),
		findOne: async ({ user_a_id, user_b_id }: { user_a_id: string; user_b_id: string }) => {
			const key = FakeRelations.pair(user_a_id, user_b_id);
			return this.friends.has(key) ? { id: key, status: 'accepted' } : null;
		},
		delete: async (key: string | RecordId) => void this.friends.delete(String(key)),
		deleteWhere: async ({ user_a_id, user_b_id }: { user_a_id: string; user_b_id: string }) =>
			void this.friends.delete(FakeRelations.pair(user_a_id, user_b_id))
	};

	readonly closeRepo = {
		closeFriendsOf: async (did: string) =>
			[...this.close].flatMap((p) => (p.startsWith(`${did} `) ? [p.split(' ')[1]] : [])),
		listing: async (did: string, others: string[]) => others.filter((o) => this.close.has(`${o} ${did}`)),
		findOne: async (p: { user_id: string; friend_id: string }) =>
			this.close.has(`${p.user_id} ${p.friend_id}`) ? p : null,
		create: async (p: { user_id: string; friend_id: string }) =>
			void this.close.add(`${p.user_id} ${p.friend_id}`),
		deleteWhere: async (p: { user_id: string; friend_id: string }) =>
			void this.close.delete(`${p.user_id} ${p.friend_id}`),
		endBetween: async (a: string, b: string) => this.end(this.close, a, b)
	};

	readonly blockRepo = {
		anyBetween: async (did: string, others: string[]) => others.some((o) => this.cutOff(did, o)),
		eitherWay: async (did: string) =>
			[...this.blocks].map((p) => p.split(' ')).flatMap(([a, b]) => (a === did ? [b] : b === did ? [a] : [])),
		findOne: async (p: { blocker_id: string; blocked_id: string }) => {
			const key = `${p.blocker_id} ${p.blocked_id}`;
			return this.blocks.has(key) ? { id: key } : null;
		},
		findMany: async (p: { blocker_id?: string; blocked_id?: string }) =>
			[...this.blocks]
				.map((key) => key.split(' '))
				.map(([blocker_id, blocked_id]) => ({ blocker_id, blocked_id }))
				.filter((r) => r.blocker_id === p.blocker_id || r.blocked_id === p.blocked_id),
		create: async (p: { blocker_id: string; blocked_id: string }) =>
			void this.blocks.add(`${p.blocker_id} ${p.blocked_id}`),
		delete: async (key: string) => void this.blocks.delete(key)
	};

	readonly followRepo = {
		findByFollower: async (did: string) =>
			[...this.followed].flatMap((p) => (p.startsWith(`${did} `) ? [{ followed_did: p.split(' ')[1] }] : [])),
		findByFollowerAndFollowed: async (a: string, b: string) =>
			this.followed.has(`${a} ${b}`) ? { followed_did: b } : null,
		followersOf: async (did: string) =>
			[...this.followed].flatMap((p) => (p.endsWith(` ${did}`) ? [p.split(' ')[0]] : [])),
		endBetween: async (a: string, b: string) => this.end(this.followed, a, b)
	};

	readonly gateway = {
		emitToUser: (to: string, { op, d }: { op: number; d: unknown }) => void this.sent.push({ to, op, d }),
		broadcastProfileUpdate: (did: string) => void this.sent.push({ to: '*', op: 0, d: { did } })
	};

	private end(pairs: Set<string>, a: string, b: string): string[] {
		return [
			[a, b],
			[b, a]
		].flatMap(([from, to]) => (pairs.delete(`${from} ${to}`) ? [from] : []));
	}
}
