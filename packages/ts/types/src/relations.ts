/** Who someone shares with, and the two sides of a block. */
import { z } from 'zod';

/**
 * Who sees a story. `followers` is everyone who follows or is a friend, and as
 * anyone can follow, it is public: other sites read those without signing in.
 * The other two never leave through a public address.
 */
export const StoryAudienceSchema = z.enum(['followers', 'friends', 'close_friends']);
export type StoryAudience = z.infer<typeof StoryAudienceSchema>;

/** `WsOp.BLOCKED_BY_UPDATE`, to the person who was blocked. */
export interface BlockedByUpdate {
	/** Who did it. */
	by: string;
	blocked: boolean;
	instance_url?: string | null;
}

/** `WsOp.CLOSE_FRIEND_UPDATE`, only to the person whose list it is. */
export interface CloseFriendUpdate {
	target: string;
	close: boolean;
}

/** `WsOp.FOLLOW_UPDATE`, only to the person who follows. */
export interface FollowUpdate {
	target: string;
	following: boolean;
	provider_url?: string | null;
}
