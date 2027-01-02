/** The site's public list of servers, and applying to join one. */
import { z } from 'zod';
import { normalizeTag } from './feed.js';

export const MAX_SERVER_TAGS = 5;
export const MAX_APPLICATION_QUESTIONS = 5;
/** Someone who was declined can try again after this long. */
export const APPLY_AGAIN_MS = 7 * 24 * 60 * 60 * 1000;

const TagSchema = z.string().transform((value, ctx) => {
	const tag = normalizeTag(value.trim());
	if (tag) return tag;
	ctx.addIssue({ code: 'custom', message: 'Only letters, numbers and _, with at least one letter' });
	return z.NEVER;
});

/** Body of `PATCH /servers/:serverId/listing`. */
export const ServerListingSchema = z.object({
	listed: z.boolean().optional(),
	tags: z
		.array(TagSchema)
		.max(MAX_SERVER_TAGS)
		.transform((tags) => [...new Set(tags)])
		.optional(),
	/** People have to apply, however they got here. */
	applications: z.boolean().optional(),
	questions: z
		.array(z.string().trim().min(1, 'Write a question').max(200))
		.max(MAX_APPLICATION_QUESTIONS)
		.optional()
});
export type ServerListing = z.infer<typeof ServerListingSchema>;

/** What the settings show. */
export interface ServerListingView extends Required<ServerListing> {
	/** An admin of the site took it off. */
	list_blocked: boolean;
}

/** One server on the public list. */
export interface ListedServer {
	id: string;
	name: string;
	description: string;
	icon_url: string | null;
	banner_url: string | null;
	tags: string[];
	member_count: number;
	applications: boolean;
	/** Where the person asking stands. */
	standing: 'none' | 'member' | 'applied';
}

export const ApplicationStatusSchema = z.enum(['open', 'accepted', 'declined', 'withdrawn']);
export type ApplicationStatus = z.infer<typeof ApplicationStatusSchema>;

/** Body of `POST /servers/:serverId/applications`. An invite is needed where the server isn't listed. */
export const ApplicationCreateSchema = z.object({
	answers: z.array(z.string().trim().max(1000)).max(MAX_APPLICATION_QUESTIONS).default([]),
	invite_code: z.string().min(1).optional()
});
export type ApplicationCreate = z.infer<typeof ApplicationCreateSchema>;

/** Body of `POST /servers/:serverId/applications/:applicationId/answer`. */
export const ApplicationDecisionSchema = z.object({
	action: z.enum(['accept', 'decline']),
	reason: z.string().trim().max(500).optional()
});
export type ApplicationDecision = z.infer<typeof ApplicationDecisionSchema>;

export interface ServerApplication {
	id: string;
	server_id: string;
	user_id: string;
	syr_instance_url?: string;
	/** With the questions as they were when they applied. */
	answers: { question: string; answer: string }[];
	status: ApplicationStatus;
	decided_by: string | null;
	reason: string | null;
	created_at: string;
	decided_at: string | null;
}

/**
 * `WsOp.APPLICATION_UPDATE`. To reviewers and to whoever applied, who isn't told
 * who decided. `server_name` is for the latter, who can't look the server up.
 */
export interface ApplicationUpdate {
	application: ServerApplication;
	server_name: string;
}

/** What joining answers: in, or the questions to answer first. */
export type JoinAnswer =
	| { server_id: string; already_member: boolean }
	| { server_id: string; application_required: true; questions: string[]; applied: boolean };
