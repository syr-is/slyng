import { describe, expect, it } from 'vitest';
import { reactionId, summariseReactions } from './reactions';

const row = (user_id: string, value: string) => ({
	user_id,
	value,
	kind: 'unicode',
	image_url: null
});

describe('summariseReactions', () => {
	it('groups by emoji in first-seen order and marks the viewer', () => {
		const out = summariseReactions([row('a', '📻'), row('b', '🔧'), row('b', '📻')], 'b');
		expect(out.map((r) => [r.value, r.count, r.me])).toEqual([
			['📻', 2, true],
			['🔧', 1, true]
		]);
	});

	it('counts a person once even if old data stored them twice', () => {
		expect(summariseReactions([row('a', '📻'), row('a', '📻')], undefined)[0]).toMatchObject({
			count: 1,
			me: false
		});
	});
});

describe('reactionId', () => {
	it('is stable, and differs per person and emoji', () => {
		const id = (u: string, v: string) => String(reactionId('message:1', u, v).id);
		expect(id('a', '📻')).toBe(id('a', '📻'));
		expect(new Set([id('a', '📻'), id('b', '📻'), id('a', '🔧')]).size).toBe(3);
	});
});
