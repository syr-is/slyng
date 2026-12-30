import { z } from 'zod';

/** People in one group conversation, whoever started it included. */
export const GROUP_LIMIT = 50;

const did = z.string().startsWith('did:').max(200);
const name = z.string().trim().max(80);

export const CreateGroupSchema = z.object({
	user_ids: z
		.array(did)
		.min(1, 'Pick at least one person')
		.max(GROUP_LIMIT - 1),
	name: name.optional()
});
export type CreateGroup = z.infer<typeof CreateGroupSchema>;

export const UpdateGroupSchema = z.object({
	/** Empty goes back to listing who is in it. */
	name: name.optional(),
	icon_url: z.url().max(2048).nullable().optional()
});
export type UpdateGroup = z.infer<typeof UpdateGroupSchema>;

export const AddGroupMemberSchema = z.object({ user_id: did });
