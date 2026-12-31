import { beforeEach, expect, it, vi } from 'vitest';
import { WsOp } from '@slyng/types';

const handlers = new Map<number, Set<(data: unknown) => void>>();
vi.mock('../ws.svelte', () => ({
	onWsEvent: (op: number, handler: (data: unknown) => void) => {
		handlers.set(op, (handlers.get(op) ?? new Set()).add(handler));
	}
}));
const { followIds } = await import('../../utils/rename-id');

const OLD = 'did:syr:z6MkOld';
const NEW = 'did:syr:zQmNew';
const OTHER = 'did:syr:zQmOther';
const move = () => {
	for (const handler of handlers.get(WsOp.IDENTITY_CHANGED) ?? []) handler({ from: OLD, to: NEW });
};
beforeEach(() => handlers.clear());

it('puts the new ID everywhere a store has the older one, and nowhere else', () => {
	const timer = setTimeout(() => {}, 0);
	const untouched = { user_id: OTHER, timer };
	const list = [
		{ user_id: OLD, deep: { mentions: [OLD, OTHER] }, content: OLD, text: `<@${OLD}>` },
		untouched
	];
	const people = new Set([OLD, OTHER]);
	const byId = new Map<string, unknown>([
		[OLD, { did: OLD }],
		['channel:1', [{ sender_id: OLD }]]
	]);
	followIds(() => [list, people, byId]);
	move();
	expect(list[0]).toEqual({
		user_id: NEW,
		deep: { mentions: [NEW, OTHER] },
		content: OLD,
		text: `<@${OLD}>`
	});
	expect(list[1]).toBe(untouched);
	expect([...people].sort()).toEqual([NEW, OTHER].sort());
	expect(Object.fromEntries(byId)).toEqual({
		[NEW]: { did: NEW },
		'channel:1': [{ sender_id: NEW }]
	});
	clearTimeout(timer);
});
