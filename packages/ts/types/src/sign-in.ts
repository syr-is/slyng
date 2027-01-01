import { z } from 'zod';
import type { MadeBy } from './integrations.js';
import { PermissionAnswerSchema, type PermissionAsk } from './grants.js';

/** How many addresses a website can have, and how many secrets at a time. */
export const WEBSITE_ADDRESSES = 10;
export const WEBSITE_SECRETS = 2;

const address = z.string().trim().min(1, 'Enter an address').max(500);

/** A website that people sign in to with Slyng. The server also checks where the addresses lead. */
export const BotWebsiteSchema = z.object({
	redirect_uris: z
		.array(address)
		.min(1, 'Enter at least one address')
		.max(WEBSITE_ADDRESSES, `Up to ${WEBSITE_ADDRESSES} addresses`),
	/** `confidential` if it has a server that can keep a secret. */
	client_type: z.enum(['confidential', 'public']),
	/** Where it is told that someone removed it. */
	backchannel_logout_uri: address.nullable()
});
export type BotWebsite = z.infer<typeof BotWebsiteSchema>;

/** Without the secret itself, which is only shown once. */
export interface WebsiteSecretView extends MadeBy {
	id: string;
	created_at: string;
}

/** `GET /bots/:did/website`. */
export interface BotWebsiteView {
	website: BotWebsite | null;
	secrets: WebsiteSecretView[];
}

/** What the website asked for, as it came to `/oauth/authorize`. The server checks it every time. */
export const SignInQuerySchema = z.object({ query: z.string().max(8000) });

/**
 * `did` is the account that the screen was shown to, in case another tab has
 * changed it since. Without an `answer` it is a no.
 */
export const SignInAnswerSchema = SignInQuerySchema.extend({
	did: z.string().max(200),
	answer: PermissionAnswerSchema.pick({ servers: true, days: true }).nullable()
});
export type SignInAnswer = z.infer<typeof SignInAnswerSchema>;

/** What the page does next: go back to the website, have them sign in, or ask. */
export type SignInStep =
	| { step: 'return'; url: string }
	| { step: 'login' }
	| { step: 'ask'; did: string; ask: PermissionAsk };
