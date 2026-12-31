import type { Permissions } from '@slyng/types';

/** What each permission lets a bot do, the ones bots ask for most first. */
export const PERMISSION_LABELS: Record<keyof typeof Permissions, string> = {
	READ_MESSAGES: 'Read messages',
	SEND_MESSAGES: 'Send messages',
	EMBED_LINKS: 'Embed links',
	ATTACH_FILES: 'Attach files',
	ADD_REACTIONS: 'Add reactions',
	CREATE_POLLS: 'Create polls',
	MENTION_EVERYONE: 'Mention everyone',
	CONNECT: 'Join calls',
	SPEAK: 'Speak in calls',
	MANAGE_MESSAGES: "Delete and pin other people's messages",
	MANAGE_CHANNELS: 'Manage channels',
	MANAGE_ROLES: 'Manage roles',
	MANAGE_EMOJIS: 'Manage emoji and GIFs',
	CREATE_INVITES: 'Create invites',
	MANAGE_INVITES: 'Manage invites',
	TIMEOUT_MEMBERS: 'Time out members',
	KICK_MEMBERS: 'Kick members',
	BAN_MEMBERS: 'Ban members',
	MUTE_MEMBERS: 'Mute members in calls',
	DEAFEN_MEMBERS: 'Deafen members in calls',
	VIEW_AUDIT_LOG: 'See the audit log',
	VIEW_REMOVED_MESSAGES: 'Read removed messages',
	VIEW_TRASH: 'See and restore the trash',
	HARD_DELETE: 'Delete things forever',
	MANAGE_SERVER: 'Manage the server',
	ADMINISTRATOR: 'Administrator: everything on this list'
};
