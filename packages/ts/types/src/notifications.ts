import { z } from 'zod';

export const NotificationLevelSchema = z.enum(['all', 'mentions', 'none']);
export type NotificationLevel = z.infer<typeof NotificationLevelSchema>;

/** What a server uses until someone picks something else. */
export const DEFAULT_SERVER_LEVEL: NotificationLevel = 'mentions';
export const DEFAULT_DM_LEVEL: NotificationLevel = 'all';

export const NotificationSettingsSchema = z.object({
	/** Show what a message says, not only that there is one. */
	previews: z.boolean(),
	/** Server or channel id → level. A channel's own level beats its server's. */
	levels: z.record(z.string(), NotificationLevelSchema),
	/** The key browsers need to accept notifications from this server. */
	push_key: z.string()
});
export type NotificationSettings = z.infer<typeof NotificationSettingsSchema>;

export const NotificationPreviewsSchema = z.object({ previews: z.boolean() });

export const NotificationLevelSetSchema = z.object({
	target: z.string().regex(/^(server|channel):[\w-]+$/),
	/** Null goes back to the default. */
	level: NotificationLevelSchema.nullable()
});
export type NotificationLevelSet = z.infer<typeof NotificationLevelSetSchema>;

export const PushEndpointSchema = z.object({ endpoint: z.url().max(2048) });
export const PushSubscribeSchema = PushEndpointSchema.extend({
	keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) })
});
export type PushSubscribe = z.infer<typeof PushSubscribeSchema>;

/** What the service worker receives. */
export interface PushMessage {
	title: string;
	body: string;
	/** Newer notifications replace older ones with the same tag. */
	tag: string;
	url: string;
}
