/**
 * Message requests: a first direct message from someone who isn't a friend
 * waits here until its recipient accepts it.
 */
import { z } from 'zod';

/** One side of a direct message. Nothing stored means accepted. */
export type DmState = 'accepted' | 'request' | 'declined';

/** How many people someone can write to for the first time in an hour. */
export const REQUESTS_PER_HOUR = 20;
export const BOT_REQUESTS_PER_HOUR = 60;

/** Body of `POST /channels/:channelId/request`, from whoever received it. */
export const DmRequestAnswerSchema = z.object({ action: z.enum(['accept', 'decline']) });
export type DmRequestAnswer = z.infer<typeof DmRequestAnswerSchema>;

/** `GET /channels/:channelId/request`: what the recipient has in common with the sender. */
export interface DmRequestContext {
	/** Names of servers. */
	servers: string[];
	/** DIDs. */
	friends: string[];
}

/** `WsOp.DM_REQUEST_UPDATE` */
export interface DmRequestUpdate {
	channel_id: string;
	/** Of the person this is sent to. */
	state: DmState;
}
