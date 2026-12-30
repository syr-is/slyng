import { describe, expect, it, vi } from 'vitest';

vi.mock('../ws.svelte', () => ({ onWsEvent: () => () => {} }));
vi.mock('../perms.svelte', () => ({ getPerms: () => ({}) }));
vi.mock('../auth.svelte', () => ({ getAuth: () => ({ identity: null }) }));
vi.stubGlobal('$state', (v: unknown) => v);

const { applyReaction } = await import('../messages.svelte');
const radio = (count: number, me: boolean) => ({ value: '📻', kind: 'unicode', count, me });
const event = { value: '📻', kind: 'unicode' };

describe('applyReaction', () => {
	it('adds, counts up, and marks yours', () => {
		expect(applyReaction([], event, true, true)).toMatchObject([radio(1, true)]);
		expect(applyReaction([radio(1, false)], event, true, true)).toEqual([radio(2, true)]);
		expect(applyReaction([radio(1, true)], event, false, true)).toEqual([radio(2, true)]);
	});

	it('ignores your own reaction if the page already has it', () => {
		expect(applyReaction([radio(1, true)], event, true, true)).toEqual([radio(1, true)]);
		expect(applyReaction([radio(1, false)], event, true, false)).toEqual([radio(1, false)]);
	});

	it('counts down and drops the last one', () => {
		expect(applyReaction([radio(2, true)], event, true, false)).toEqual([radio(1, false)]);
		expect(applyReaction([radio(1, true)], event, true, false)).toEqual([]);
	});
});
