import { describe, expect, it } from 'vitest';
import type { PollRow } from './message.repository';
import { countVotes, voteProblem } from './poll-results';

const poll: PollRow = {
	question: 'Which night?',
	options: [
		{ id: '1', text: 'Tuesday' },
		{ id: '2', text: 'Thursday' }
	],
	multiple: false,
	anonymous: false,
	ends_at: new Date('2026-12-01T12:00:00Z')
};
const before = new Date('2026-12-01T11:59:59Z');

describe('countVotes', () => {
	it('counts people apart from votes, and lists options nobody picked', () => {
		const out = countVotes({ ...poll, multiple: true }, [
			{ options: ['1', 'gone'] },
			{ options: ['1'] }
		]);
		expect(out).toEqual({
			counts: [
				{ option: '1', count: 2 },
				{ option: '2', count: 0 }
			],
			voters: 2
		});
	});
});

describe('voteProblem', () => {
	it('accepts a valid choice, and taking one back', () => {
		expect(voteProblem(poll, ['1'], before)).toBeNull();
		expect(voteProblem(poll, [], before)).toBeNull();
		expect(voteProblem({ ...poll, multiple: true }, ['1', '2'], before)).toBeNull();
	});

	it('refuses late, extra, repeated and unknown choices', () => {
		expect(voteProblem(poll, ['1'], poll.ends_at)).toMatch(/ended/);
		expect(voteProblem(poll, ['1', '2'], before)).toMatch(/one option/);
		expect(voteProblem({ ...poll, multiple: true }, ['1', '1'], before)).toMatch(/once/);
		expect(voteProblem(poll, ['3'], before)).toMatch(/not in this poll/);
	});
});
