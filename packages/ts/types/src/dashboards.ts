import { z } from 'zod';

/** Where a dashboard can open: a channel of its own, a call, or direct messages with the bot. */
export const DASHBOARD_SURFACES = ['channel', 'call', 'dm'] as const;
export type DashboardSurface = (typeof DASHBOARD_SURFACES)[number];

/** A bot's own website. The server also checks that its origin isn't one of the site's. */
export const BotDashboardSchema = z.object({
	name: z.string().trim().min(1, 'Give it a name').max(40),
	url: z
		.url({ protocol: /^https?$/, error: 'Enter a web address, starting with https://' })
		.max(500),
	surfaces: z.array(z.enum(DASHBOARD_SURFACES)).min(1, 'Choose at least one place')
});
export type BotDashboard = z.infer<typeof BotDashboardSchema>;

/** A row of `GET /channels/:id/dashboards`: one that can be opened there now. */
export interface DashboardView {
	bot_did: string;
	bot_name: string;
	bot_avatar_url: string | null;
	name: string;
	/** Shown to the person, who agrees to open exactly this one. */
	origin: string;
	/** They haven't opened it at this origin before. */
	first_time: boolean;
}

/** A row of `GET /servers/:id/dashboards`: what a dashboard channel can show. */
export type DashboardChoice = Pick<DashboardView, 'bot_did' | 'bot_name' | 'name'>;

export const OpenDashboardSchema = z.object({
	bot_did: z.string().startsWith('did:').max(200),
	origin: z.string().max(300)
});

/** A path on the site, with a ticket after the `#`. Works once and for a minute. */
export interface OpenedDashboard {
	path: string;
}

const secret = z.string().min(20).max(100);
export const DashboardTicketSchema = z.object({ ticket: secret });

/** What the wrapper page gets for its ticket. */
export interface DashboardSession {
	/** Lets it ask for statements for this one dashboard, and nothing else. */
	grant: string;
	site: string;
	src: string;
	origin: string;
	name: string;
	bot_name: string;
	bot_avatar_url: string | null;
	surface: DashboardSurface;
	/** Only there are friends listed, so it isn't asked for them elsewhere. */
	in_server: boolean;
	shares_profile: boolean;
	/** They said no, so it can't ask again before this moment. */
	ask_again_at: string | null;
	/** Never without the profile. */
	shares_friends: boolean;
	/** The same for their friends. Each has a time of its own. */
	ask_friends_again_at: string | null;
}

/** Made by the dashboard's own server, so only it can tell a used one from a new one. */
export const DashboardNonceSchema = z.string().regex(/^[\w-]{8,200}$/);
export const DashboardStatementSchema = z.object({ grant: secret, nonce: DashboardNonceSchema });
/** An answer to one of the questions: who they are, or who their friends are. */
export const DashboardAnswerSchema = z.object({ grant: secret, share: z.boolean() });
/** The most friends in one statement, which has to fit into a message of 16 KB. */
export const MAX_DASHBOARD_FRIENDS = 200;

/** A row of `GET /dashboards/shared`: a bot that is told who you are. */
export interface SharedDashboard {
	/** It is told who your friends are as well. */
	shares_friends: boolean;
	bot_did: string;
	bot_name: string;
	bot_avatar_url: string | null;
}
