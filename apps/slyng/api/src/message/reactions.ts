import { createHash } from 'node:crypto';
import { RecordId } from 'surrealdb';
import type { ReactionSummary } from '@slyng/types';
import type { MessageReactionRow } from './message.repository';

/** One row per person, per emoji, per message. */
export function reactionId(messageId: string, userId: string, value: string): RecordId {
	const key = createHash('sha256')
		.update(JSON.stringify([messageId, userId, value]))
		.digest('hex');
	return new RecordId('message_reaction', key);
}

/**
 * Group one message's reactions by emoji, in the order they first appeared.
 * Counts people rather than rows: before v1.1 the same person could be stored
 * twice for the same emoji.
 */
export function summariseReactions(
	rows: Pick<MessageReactionRow, 'user_id' | 'value' | 'kind' | 'image_url'>[],
	viewerId: string | undefined
): ReactionSummary[] {
	const groups = new Map<string, { people: Set<string>; summary: ReactionSummary }>();
	for (const row of rows) {
		let group = groups.get(row.value);
		if (!group) {
			group = {
				people: new Set(),
				summary: {
					value: row.value,
					count: 0,
					me: false,
					kind: row.kind ?? 'unicode',
					image_url: row.image_url ?? undefined
				}
			};
			groups.set(row.value, group);
		}
		group.people.add(row.user_id);
		group.summary.count = group.people.size;
		if (row.user_id === viewerId) group.summary.me = true;
	}
	return [...groups.values()].map((g) => g.summary);
}
