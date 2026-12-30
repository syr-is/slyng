import { z } from 'zod';
import type { Thread } from './generated.js';

/** A thread archives itself after this long without a message. */
export const THREAD_QUIET_DAYS = 7;

const name = z.string().trim().min(1, 'Give the thread a name').max(100);

export const CreateThreadSchema = z.object({ name, message_id: z.string().startsWith('message:') });
export type CreateThread = z.infer<typeof CreateThreadSchema>;

export const UpdateThreadSchema = z.object({
	name: name.optional(),
	archived: z.boolean().optional()
});
export type UpdateThread = z.infer<typeof UpdateThreadSchema>;

/** A thread as one person sees it. */
export type ThreadView = Thread & { following: boolean; unread: boolean };

export const isArchived = (thread: Pick<Thread, 'active_until'>, now = Date.now()): boolean =>
	new Date(thread.active_until).getTime() <= now;
