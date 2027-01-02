/**
 * Permission bit flags for server roles.
 * Stored as BigInt string in DB, computed with bitwise ops.
 *
 * The schema shapes (`PermissionOverrideSchema`, `PermissionScopeTypeSchema`,
 * etc.) live in `./generated.ts` and come from the Rust source of truth.
 * This file owns the constants + helpers that aren't expressible as a
 * data shape.
 */

export const Permissions = {
	SEND_MESSAGES: 1n << 0n,
	READ_MESSAGES: 1n << 1n,
	MANAGE_MESSAGES: 1n << 2n,
	EMBED_LINKS: 1n << 3n,
	ATTACH_FILES: 1n << 4n,
	ADD_REACTIONS: 1n << 5n,
	MENTION_EVERYONE: 1n << 6n,
	/** Add / remove a server's custom emoji, sticker, and GIF sets. */
	MANAGE_EMOJIS: 1n << 7n,
	CREATE_POLLS: 1n << 8n,

	CONNECT: 1n << 10n,
	SPEAK: 1n << 11n,
	MUTE_MEMBERS: 1n << 12n,
	DEAFEN_MEMBERS: 1n << 13n,
	/** Stop a member from posting, reacting or joining calls for a while. */
	TIMEOUT_MEMBERS: 1n << 14n,
	/** Let people who applied in, or not. */
	REVIEW_APPLICATIONS: 1n << 15n,

	MANAGE_CHANNELS: 1n << 20n,
	MANAGE_ROLES: 1n << 21n,
	MANAGE_SERVER: 1n << 22n,
	CREATE_INVITES: 1n << 23n,
	KICK_MEMBERS: 1n << 24n,
	BAN_MEMBERS: 1n << 25n,
	MANAGE_INVITES: 1n << 26n,
	VIEW_REMOVED_MESSAGES: 1n << 27n,
	VIEW_AUDIT_LOG: 1n << 28n,
	VIEW_TRASH: 1n << 29n,

	ADMINISTRATOR: 1n << 30n,

	HARD_DELETE: 1n << 31n
} as const;

export type PermissionName = keyof typeof Permissions;

/** What each permission lets a bot do, the ones bots ask for most first. */
export const PERMISSION_LABELS: Record<PermissionName, string> = {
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
	REVIEW_APPLICATIONS: 'Review applications to join',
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

export const DEFAULT_PERMISSIONS =
	Permissions.SEND_MESSAGES |
	Permissions.READ_MESSAGES |
	Permissions.EMBED_LINKS |
	Permissions.ATTACH_FILES |
	Permissions.ADD_REACTIONS |
	Permissions.CREATE_POLLS |
	Permissions.CONNECT |
	Permissions.SPEAK |
	Permissions.CREATE_INVITES;

export const ALL_PERMISSIONS = Object.values(Permissions).reduce((a, b) => a | b, 0n);

export function hasPermission(permissions: bigint | string, flag: bigint): boolean {
	const p = typeof permissions === 'string' ? BigInt(permissions) : permissions;
	if (p & Permissions.ADMINISTRATOR) return true;
	return (p & flag) === flag;
}

/** Which of `wanted` someone with these permissions lacks. */
export function missingPermissions(permissions: bigint | string, wanted: bigint): PermissionName[] {
	return (Object.keys(PERMISSION_LABELS) as PermissionName[]).filter(
		(name) => wanted & Permissions[name] && !hasPermission(permissions, Permissions[name])
	);
}

export function addPermission(permissions: bigint | string, flag: bigint): string {
	const p = typeof permissions === 'string' ? BigInt(permissions) : permissions;
	return (p | flag).toString();
}

export function removePermission(permissions: bigint | string, flag: bigint): string {
	const p = typeof permissions === 'string' ? BigInt(permissions) : permissions;
	return (p & ~flag).toString();
}
