import type { PollResults } from '@slyng/types';
import type { PollRow, PollVoteRow } from './message.repository';

/** Count votes per option, options nobody picked included. */
export function countVotes(poll: PollRow, votes: Pick<PollVoteRow, 'options'>[]): PollResults {
	const counts = new Map(poll.options.map((o) => [o.id, 0]));
	for (const vote of votes) {
		for (const option of vote.options) {
			const count = counts.get(option);
			if (count !== undefined) counts.set(option, count + 1);
		}
	}
	return {
		counts: [...counts].map(([option, count]) => ({ option, count })),
		voters: votes.length
	};
}

/** The reason a choice can't be accepted, or null when it can. */
export function voteProblem(poll: PollRow, options: string[], now = new Date()): string | null {
	if (new Date(poll.ends_at) <= now) return 'This poll has ended';
	if (new Set(options).size !== options.length) return 'Each option can only be picked once';
	if (options.length > 1 && !poll.multiple) return 'Pick one option';
	const known = new Set(poll.options.map((o) => o.id));
	return options.every((o) => known.has(o)) ? null : 'That option is not in this poll';
}
