import { z } from 'zod';
import {
	ConfirmField,
	type BotAction,
	type BotPerson,
	type BotRole,
	type SandboxView
} from './bot-teams.js';
import { BotDashboardSchema, type BotDashboard } from './dashboards.js';
import { LocalUsernameSchema } from './idp.js';
import type { Command } from './interactions.js';
import { ALL_PERMISSIONS } from './permission.js';

/** What a webhook's messages carry as `sender_id`, in place of a DID. */
export const WEBHOOK_SENDER = 'webhook:';
/** A bot signs its requests with `Authorization: Bot <token>`. */
export const BOT_TOKEN_PREFIX = 'Bot ';
export const BOTS_PER_PERSON = 25;
export const TOKENS_PER_BOT = 5;
export const WEBHOOKS_PER_CHANNEL = 15;

const name = z.string().trim().min(1, 'Give it a name').max(80);
const picture = z.url().max(2048).nullable().optional();

export const CreateBotSchema = z.object({
	username: LocalUsernameSchema,
	display_name: name,
	/** The team it belongs to, or else whoever makes it. */
	team_id: z.string().startsWith('bot_team:').max(100).optional()
});
/** Into a team, or out of it to whoever asks. */
export const MoveBotSchema = z.object({
	team_id: z.string().startsWith('bot_team:').max(100).nullable(),
	...ConfirmField
});
export type CreateBot = z.infer<typeof CreateBotSchema>;

/** A permission bitmask, holding only permissions that exist. */
export const PermissionBitsSchema = z
	.string()
	.refine(
		(v) => /^\d{1,20}$/.test(v) && (BigInt(v) & ~ALL_PERMISSIONS) === 0n,
		'Unknown permission'
	);

export const BotProfileSchema = z.object({
	display_name: name,
	description: z.string().trim().max(500).default('')
});

export const UpdateBotSchema = z.object({
	display_name: name.optional(),
	description: z.string().trim().max(500).optional(),
	avatar_url: picture,
	is_public: z.boolean().optional(),
	/** On the site's list of bots. Needs to be public and to have a description. */
	listed: z.boolean().optional(),
	/** What the install link asks for. */
	install_permissions: PermissionBitsSchema.optional(),
	/** Null takes it away. */
	dashboard: BotDashboardSchema.nullable().optional()
});
export type UpdateBot = z.infer<typeof UpdateBotSchema>;

export const AddBotSchema = z.object({
	did: z.string().startsWith('did:').max(200),
	/** Goes into a role of its own. Absent or 0: no role. */
	permissions: PermissionBitsSchema.optional()
});

export interface BotView {
	did: string;
	username: string;
	display_name: string;
	description: string;
	avatar_url: string | null;
	is_public: boolean;
	listed: boolean;
	/** An admin of the site took it off the list, and only an admin can lift that. */
	list_blocked: boolean;
	install_permissions: string;
	dashboard: BotDashboard | null;
	server_count: number;
	// From here on, only from sites since 1.4.1.
	team?: { id: string; name: string } | null;
	role?: BotRole;
	/** What you may do with it. */
	can?: BotAction[];
	/** If it is one. */
	sandbox?: SandboxView | null;
	/** The bot that a sandbox belongs to. */
	production?: { did: string; display_name: string } | null;
	/** Of the bot, or next to this one. */
	sandboxes?: SandboxView[];
	/** How many the site allows for each bot. */
	sandbox_limit?: number;
}

export const CreateBotTokenSchema = z.object({
	name: z.string().trim().min(1, 'Give it a name').max(40)
});

/** Who made a secret, so that a team knows who has seen it. */
export interface MadeBy {
	made_by?: BotPerson | null;
	/** They can't manage the bot anymore but may still know it. */
	replace_now?: boolean;
}

/** Never the token itself: that is only in the answer that made it. */
export interface BotTokenView extends MadeBy {
	id: string;
	name: string;
	created_at: string;
	last_used_at: string | null;
	/** It was replaced and stops working then. */
	ends_at?: string | null;
}

/** A row of `GET /bots/:did/commands`. */
export type BotCommandView = Command & { server_name?: string };

/** A row of `GET /bots/:did/servers`. */
export interface BotServerView {
	id: string;
	name: string;
	icon_url: string | null;
	joined_at: string;
	/** Made for this sandbox. */
	test?: boolean;
}

/** A row of `GET /bots/listed`. */
export interface ListedBotView {
	did: string;
	name: string;
	description: string;
	avatar_url: string | null;
	/** The bot itself if it belongs to a team. */
	owner_did: string;
	/** The team that made it. */
	team_name?: string;
	/** Where the owner's profile is. */
	owner_instance_url?: string;
	server_count: number;
}

/** `GET /bots/:did/install`: the bot, and where this person could add it. */
export interface BotInstallView {
	did: string;
	username: string;
	display_name: string;
	description: string;
	avatar_url: string | null;
	/** The team or person behind it, and who is in the team if it shows that. */
	maker?: { name: string; team: boolean; members: string[] };
	/** The name of the sandbox, if it is one. */
	sandbox?: string | null;
	/** What it asks for. */
	permissions: string;
	/** Its commands that need the bot to have certain permissions. */
	commands: { name: string; bot_permissions: string }[];
	servers: {
		id: string;
		name: string;
		icon_url: string | null;
		/** What this person can give it there. */
		grantable: string;
		/** What everyone there may do, and so the bot as well. */
		everyone: string;
		installed: boolean;
	}[];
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
