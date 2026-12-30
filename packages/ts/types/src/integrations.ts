import { z } from 'zod';
import { LocalUsernameSchema } from './idp.js';

/** What a webhook's messages carry as `sender_id`, in place of a DID. */
export const WEBHOOK_SENDER = 'webhook:';
/** A bot signs its requests with `Authorization: Bot <token>`. */
export const BOT_TOKEN_PREFIX = 'Bot ';
export const BOTS_PER_PERSON = 25;
export const WEBHOOKS_PER_CHANNEL = 15;

const name = z.string().trim().min(1, 'Give it a name').max(80);
const picture = z.url().max(2048).nullable().optional();

export const CreateBotSchema = z.object({ username: LocalUsernameSchema, display_name: name });
export type CreateBot = z.infer<typeof CreateBotSchema>;

export const UpdateBotSchema = z.object({ display_name: name.optional(), avatar_url: picture });
export type UpdateBot = z.infer<typeof UpdateBotSchema>;

export const AddBotSchema = z.object({ did: z.string().startsWith('did:').max(200) });

export interface BotView {
	did: string;
	username: string;
	display_name: string;
	avatar_url: string | null;
	servers: { id: string; name: string }[];
}

export const CreateWebhookSchema = z.object({
	channel_id: z.string().startsWith('channel:', 'Pick a channel'),
	name,
	avatar_url: picture
});
export type CreateWebhook = z.infer<typeof CreateWebhookSchema>;

export const UpdateWebhookSchema = CreateWebhookSchema.partial();
export type UpdateWebhook = z.infer<typeof UpdateWebhookSchema>;

export interface WebhookView {
	id: string;
	channel_id: string;
	name: string;
	avatar_url: string | null;
}

/** What a program sends to a webhook's address. Anything else is ignored. */
export const WebhookPostSchema = z.object({
	content: z.string().trim().min(1, 'A message needs content').max(4000)
});
