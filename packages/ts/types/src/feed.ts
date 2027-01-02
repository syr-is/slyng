/** Feeds of posts, and the hashtags and mentions in them. */
import { z } from 'zod';
import type { OwnedPost } from './posts.js';
import { ReportReasonSchema, type Report } from './moderation.js';

/** The longest post one can write in the box above the feed. */
export const MAX_QUICK_POST = 280;
export const MAX_POST_TAGS = 10;
export const MAX_TAG_LENGTH = 50;
export const MAX_POST_MENTIONS = 20;

// Everything in these has a limit. Without one, a post of nothing but brackets takes hours.
const LINK = /!?\[(?:\\.|[^\]\\]){0,300}\]\([^)\s]{0,1000}(?:\s{1,10}"[^"]{0,300}")?\)/g;
const MENTION = /(?<!!)\[@(?:\\.|[^\]\\]){0,300}\]\(([^)\s]{1,1000})\)/g;
const PROFILE = /\/u\/(did(?::|%3A)[^?#/]+)/i;
/** What is further back in a post isn't searched. */
const MAX_SEARCHED = 100_000;
const withoutCode = (text: string) =>
	text
		.slice(0, MAX_SEARCHED)
		.replace(/^(```|~~~)[\s\S]*?(?:^\1|$(?![\s\S]))/gm, ' ')
		.replace(/(`+)[\s\S]*?\1/g, ' ');

/** As it is stored and looked up: `#Café` and `#café` are the same. Null if it can't be one. */
export function normalizeTag(tag: string): string | null {
	const name = tag.replace(/^#/, '').normalize('NFKC').toLowerCase();
	if (!/^[\p{L}\p{M}\p{N}_]+$/u.test(name) || !/[\p{L}]/u.test(name)) return null;
	return [...name].length <= MAX_TAG_LENGTH ? name : null;
}

/** Where a hashtag is in plain text. What is in front may not be part of a word or an address. */
export const TAG_IN_TEXT = /(?<![\p{L}\p{M}\p{N}_/#&])#([\p{L}\p{M}\p{N}_]+)/gu;

/** The hashtags in a post's Markdown, without those in code and links. */
export function tagsIn(markdown: string): string[] {
	const text = withoutCode(markdown)
		// Editors write `#a\_b`, which reads `#a_b`.
		.replace(/\\([_#])/g, '$1')
		.replace(LINK, ' ')
		.replace(/\bhttps?:\/\/\S+/gi, ' ');
	const tags = new Set<string>();
	for (const [, name] of text.matchAll(TAG_IN_TEXT)) {
		const tag = normalizeTag(name);
		if (tag) tags.add(tag);
		if (tags.size === MAX_POST_TAGS) break;
	}
	return [...tags];
}

/** A mention in a post is a link to a profile, which every site can show. */
export function mentionLink(name: string, did: string, site: string): string {
	const label = name.replace(/[\\[\]]/g, '\\$&').replace(/\s+/g, ' ');
	return `[@${label}](${site.replace(/\/+$/, '')}/u/${encodeURIComponent(did)})`;
}

/** The IDs of those mentioned in a post's Markdown. */
export function mentionsIn(markdown: string): string[] {
	const dids = new Set<string>();
	for (const [, url] of withoutCode(markdown).matchAll(MENTION)) {
		const param = PROFILE.exec(url)?.[1];
		if (!param) continue;
		try {
			dids.add(decodeURIComponent(param));
		} catch {
			continue;
		}
		if (dids.size === MAX_POST_MENTIONS) break;
	}
	return [...dids];
}

/** What the heart below a post adds, an ordinary reaction. */
export const LIKE = '❤️';

/** A post in a list, with what it says in full and how many answered. */
export interface FeedPost extends OwnedPost {
	instance_url: string;
	tags: string[];
	comment_count: number;
	reaction_count: number;
	/** Whether whoever asked reacted with `LIKE`. */
	liked?: boolean;
}

/** One page, newest first. `next` is for the page after it, null at the end. */
export interface FeedPage {
	items: FeedPost[];
	next: string | null;
}

export interface PopularTag {
	tag: string;
	/** Public posts with it in the last seven days. */
	count: number;
}

/** Someone to follow. Their name and picture come from their profile. */
export interface SuggestedPerson {
	did: string;
	instance_url: string;
	last_post_at: string;
}

/** `WsOp.FEED_UPDATE`: a public post was published, changed or taken away. Says nothing of what is in it. */
export interface FeedUpdate {
	did: string;
	local_id: string;
	kind: 'new' | 'changed' | 'gone';
	tags: string[];
}

/** Someone mentioned you in a post. Also what `WsOp.POST_MENTION` carries. */
export interface PostMention {
	post: FeedPost;
	created_at: string;
}

/** Mentions, newest first. */
export interface PostMentionPage {
	items: PostMention[];
	next: string | null;
}

/** Body of a report to the admins of the site, about a post or a server on the public list. */
export const SiteReportCreateSchema = z.object({
	kind: z.enum(['post', 'server']),
	/** Of the post's author. */
	did: z.string().min(1).optional(),
	/** The post's or the server's. */
	id: z.string().min(1),
	reason: ReportReasonSchema,
	details: z.string().trim().max(1000).optional()
});
export type SiteReportCreate = z.infer<typeof SiteReportCreateSchema>;

export interface SiteReport extends Pick<
	Report,
	'id' | 'reporter_id' | 'reason' | 'details' | 'status' | 'closed_by' | 'closed_at' | 'created_at'
> {
	kind: SiteReportCreate['kind'];
	/** The post's author, or the server's owner. */
	target_did: string;
	target_id: string;
	/** What it said when it was reported. */
	content: string | null;
	/** Of a post: whether it is hidden now, or `gone`. */
	post_state?: 'shown' | 'hidden' | 'gone';
}
