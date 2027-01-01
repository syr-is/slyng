import { z } from 'zod';

/** What a message has in it, noted on it when it is written or edited. */
export const CONTENT_KINDS = [
	'link',
	'image',
	'video',
	'audio',
	'file',
	'embed',
	'poll'
] as const;
export const ContentKindSchema = z.enum(CONTENT_KINDS);
export type ContentKind = z.infer<typeof ContentKindSchema>;

const URL_RE = /https?:\/\/\S+/i;

/** What a message has in it. One that is still encrypted says nothing. */
export function contentKinds(message: {
	content?: string;
	attachments?: { mime_type?: string }[];
	embeds?: unknown[];
	poll?: unknown;
}): ContentKind[] {
	const files = message.attachments ?? [];
	const embeds = !!message.embeds?.length;
	const some = (type: string) => files.some((file) => file.mime_type?.startsWith(`${type}/`));
	const has: Record<ContentKind, boolean> = {
		link: embeds || URL_RE.test(message.content ?? ''),
		image: some('image'),
		video: some('video'),
		audio: some('audio'),
		file: files.length > 0,
		embed: embeds,
		poll: !!message.poll
	};
	return CONTENT_KINDS.filter((kind) => has[kind]);
}

const day = z
	.string()
	.refine((text) => !text || /^\d{4}-\d{2}-\d{2}$/.test(text), 'Use a date like 2026-05-31');

/** Everything a search can be narrowed to, as the filter window has it. */
export const MessageFiltersSchema = z
	.object({
		/** Any of these people wrote it. */
		senders: z.array(z.string()).max(25),
		/** It mentions any of them. */
		mentions: z.array(z.string()).max(25),
		/** It is in any of these channels, or in a thread there. */
		channels: z.array(z.string()).max(50),
		/** It has any of these in it. */
		has: z.array(ContentKindSchema),
		author: z.enum(['anyone', 'people', 'bots']),
		pinned: z.boolean(),
		/** Days, both included. Empty for no limit. */
		since: day,
		until: day
	})
	.refine(({ since, until }) => !since || !until || since <= until, {
		message: 'This is before the first day',
		path: ['until']
	});
export type MessageFilters = z.infer<typeof MessageFiltersSchema>;

export const NO_MESSAGE_FILTERS: MessageFilters = {
	senders: [],
	mentions: [],
	channels: [],
	has: [],
	author: 'anyone',
	pinned: false,
	since: '',
	until: ''
};

export type MessageOrder = 'newest' | 'oldest';

/** The same in an address, where lists are separated by commas. */
export const MessageSearchQuerySchema = z.object({
	q: z.string().max(1000).optional(),
	sender_id: z.string().optional(),
	channel_id: z.string().optional(),
	mentions: z.string().optional(),
	has: z.string().optional().describe(`Any of ${CONTENT_KINDS.join(', ')}`),
	author: z.enum(['people', 'bots']).optional(),
	pinned: z.string().optional(),
	since: z.string().optional(),
	until: z.string().optional(),
	order: z.enum(['newest', 'oldest']).optional(),
	cursor: z.string().max(200).optional().describe('`next` of the page before'),
	limit: z.string().optional(),
	offset: z.string().optional(),
	partial: z
		.string()
		.optional()
		.describe('`true` to get what was found so far when a search takes long, and go on with `next`')
});
