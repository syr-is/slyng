/** Who someone shares with, and the two sides of a block. */
import { z } from 'zod';
import type { PublicStorySlide } from './idp.js';

/**
 * Who sees a story. `followers` is everyone who follows or is a friend, and as
 * anyone can follow, it is public: other sites read those without signing in.
 * The other two never leave through a public address.
 */
export const StoryAudienceSchema = z.enum(['followers', 'friends', 'close_friends']);
export type StoryAudience = z.infer<typeof StoryAudienceSchema>;

/** A story as shown to someone who is signed in. */
export interface VisibleStory extends PublicStorySlide {
	audience: StoryAudience;
	/** When `url` stops working. Null for the public ones, which keep theirs. */
	expires_at: string | null;
}

/** What one person shows right now to whoever asks, oldest first. */
export interface PersonStories {
	did: string;
	instance_url: string;
	/** One of them is only for their close friends. */
	for_close_friends: boolean;
	slides: VisibleStory[];
}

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
