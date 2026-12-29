import { z } from 'zod';

export const MAX_POLL_OPTIONS = 10;
/** Longest a poll can run, in hours: four weeks. */
export const MAX_POLL_HOURS = 28 * 24;

export const PollCreateSchema = z.object({
	question: z.string().trim().min(1, 'Ask a question').max(300),
	options: z
		.array(z.string().trim().min(1, 'Fill this in or remove it').max(100))
		.min(2, 'Add at least two options')
		.max(MAX_POLL_OPTIONS)
		.refine((list) => new Set(list).size === list.length, 'Two options are the same'),
	multiple: z.boolean(),
	anonymous: z.boolean(),
	hours: z.number().int().min(1).max(MAX_POLL_HOURS)
});
export type PollCreate = z.infer<typeof PollCreateSchema>;

/** The complete choice each time; an empty list takes the vote back. */
export const PollVoteSchema = z.object({
	options: z.array(z.string().max(20)).max(MAX_POLL_OPTIONS)
});
export type PollVote = z.infer<typeof PollVoteSchema>;

export const PollVoterSchema = z.object({ user_id: z.string(), created_at: z.string() });
export type PollVoter = z.infer<typeof PollVoterSchema>;
