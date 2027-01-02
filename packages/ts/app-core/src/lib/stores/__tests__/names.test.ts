import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WsOp } from '@slyng/types';

const handlers = new Map<number, Set<(data: unknown) => void>>();
vi.mock('../ws.svelte', () => ({
	send: () => {},
	onWsEvent: (op: number, handler: (data: unknown) => void) => {
		handlers.set(op, (handlers.get(op) ?? new Set()).add(handler));
	}
}));
const emit = (op: number, data: unknown = {}) =>
	handlers.get(op)?.forEach((handler) => void handler(data));
const profiles = await import('../profiles.svelte');
const store = await import('../members.svelte');

const SITE = 'https://home.example';
const SERVER = 'server:1';
let online = true;
let asked = 0;
let people = 0;
let did: string;

beforeEach(() => {
	vi.useFakeTimers();
	[online, asked, did] = [true, 0, `did:syr:person${++people}`];
	vi.stubGlobal('fetch', async (url: string) => {
		asked++;
		if (!online) throw new TypeError('Failed to fetch');
		const isManifest = decodeURIComponent(String(url)).includes('/.well-known/syr/');
		const profile = { data: { display_name: 'Maren' } };
		return Response.json(isManifest ? { endpoints: { profile: `${SITE}/p` } } : profile);
	});
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});
const name = () => profiles.displayName(profiles.resolveProfile(did, SITE), did);
const settle = () => vi.advanceTimersByTimeAsync(0);

it('looks a name up again after it failed, less and less often', async () => {
	online = false;
	name();
	await settle();
	expect([name(), asked]).toEqual([did.slice(0, 12), 1]);
	await vi.advanceTimersByTimeAsync(60_000);
	expect(asked).toBeGreaterThan(2);
	expect(asked).toBeLessThan(6);
	online = true;
	await vi.advanceTimersByTimeAsync(5 * 60_000);
	expect(name()).toBe('Maren');
	const done = asked;
	await vi.advanceTimersByTimeAsync(20 * 60_000);
	expect(asked).toBe(done);

	// The next trouble starts with a short wait again.
	online = false;
	did = `did:syr:person${++people}`;
	name();
	await settle();
	online = true;
	await vi.advanceTimersByTimeAsync(5_000);
	expect(name()).toBe('Maren');
});

it('looks it up right away once the connection is back', async () => {
	online = false;
	name();
	await settle();
	online = true;
	emit(WsOp.READY);
	await settle();
	expect(name()).toBe('Maren');
});

it('gets the members again, with those who came while that was on its way', async () => {
	const member = (user_id: string) => ({ user_id, server_id: SERVER }) as never;
	store.setMembers(SERVER, [member('a'), member('left')]);
	let loads = 0;
	await store.refreshMembers(async () => {
		// The first list is from before this one came.
		if (++loads === 1) {
			emit(WsOp.MEMBER_UPDATE, { ...(member('c') as object), syr_instance_url: SITE });
			return [member('a'), member('b')];
		}
		return [member('a'), member('b'), member('c')];
	});
	expect(store.getMembers().list.map((m) => m.user_id)).toEqual(['a', 'b', 'c']);
	expect(loads).toBe(2);
});

it('leaves out a list that a later one replaced, and tries again later when it is busy', async () => {
	const member = (user_id: string) => ({ user_id, server_id: SERVER }) as never;
	const ids = () => store.getMembers().list.map((m) => m.user_id);
	store.setMembers(SERVER, []);
	let answer = (_: never[]) => {};
	const slow = store.refreshMembers(() => new Promise((done) => (answer = done)));
	await store.refreshMembers(async () => [member('a'), member('new')]);
	answer([member('a')]);
	await slow;
	expect(ids()).toEqual(['a', 'new']);

	let busy = true;
	await store.refreshMembers(async () => {
		if (busy) emit(WsOp.MEMBER_UPDATE, member('a'));
		return [member('a'), member('new'), member('late')];
	});
	expect(ids()).toEqual(['a', 'new']);
	busy = false;
	await vi.advanceTimersByTimeAsync(5_000);
	expect(ids()).toEqual(['a', 'new', 'late']);
});
