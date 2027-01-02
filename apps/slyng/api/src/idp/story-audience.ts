import { StoryAudienceSchema, type StoryAudience } from '@slyng/types';

/** What someone is to the person whose story it is. */
export interface Relation {
	self?: boolean;
	friend?: boolean;
	/** On the list of the person whose story it is. */
	close?: boolean;
	/** Whoever of the two did it. */
	blocked?: boolean;
}

/** Null for anything unknown, which nobody but its author gets to see. */
export function audienceOf(row: { audience?: unknown; is_public: boolean }): StoryAudience | null {
	const audience = row.audience ?? (row.is_public ? 'followers' : null);
	return StoryAudienceSchema.safeParse(audience).data ?? null;
}

/** Following isn't asked for: anyone can, so those stories are public. */
export function maySee(audience: StoryAudience | null, to: Relation): boolean {
	if (to.self) return true;
	if (to.blocked) return false;
	if (audience === 'followers') return true;
	if (audience === 'friends') return !!to.friend;
	// The list may still name someone who isn't a friend any more.
	return audience === 'close_friends' && !!to.friend && !!to.close;
}
