import { z } from 'zod';

/** Longest timeout, in seconds: four weeks. */
export const MAX_TIMEOUT_SECONDS = 28 * 24 * 60 * 60;
/** Longest slow mode interval, in seconds: six hours. */
export const MAX_SLOW_MODE_SECONDS = 6 * 60 * 60;

export const TimeoutMemberSchema = z.object({
	seconds: z.number().int().min(1).max(MAX_TIMEOUT_SECONDS),
	reason: z.string().trim().max(500).optional()
});
export type TimeoutMember = z.infer<typeof TimeoutMemberSchema>;

export const ReportReasonSchema = z.enum([
	'spam',
	'harassment',
	'hate',
	'sexual',
	'danger',
	'other'
]);
export type ReportReason = z.infer<typeof ReportReasonSchema>;

export const ReportCreateSchema = z.object({
	reason: ReportReasonSchema,
	details: z.string().trim().max(1000).optional()
});
export type ReportCreate = z.infer<typeof ReportCreateSchema>;

export const ReportStatusSchema = z.enum(['open', 'resolved', 'dismissed']);
export type ReportStatus = z.infer<typeof ReportStatusSchema>;

export const ReportCloseSchema = z.object({ status: z.enum(['resolved', 'dismissed']) });
export type ReportClose = z.infer<typeof ReportCloseSchema>;

export const ReportSchema = z.object({
	id: z.string(),
	server_id: z.string(),
	reporter_id: z.string(),
	/** The person being reported. */
	target_user_id: z.string(),
	/** Set when a message was reported rather than a person. */
	message_id: z.string().nullish(),
	channel_id: z.string().nullish(),
	/** The message as it read when reported, in case it is edited or removed. */
	content: z.string().nullish(),
	reason: ReportReasonSchema,
	details: z.string().nullish(),
	status: ReportStatusSchema,
	closed_by: z.string().nullish(),
	closed_at: z.string().nullish(),
	created_at: z.string()
});
export type Report = z.infer<typeof ReportSchema>;
