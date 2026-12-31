/** The same bits as in Slyng itself. A test keeps the two in step. */
export const PermissionFlags = {
	SEND_MESSAGES: 1n << 0n,
	READ_MESSAGES: 1n << 1n,
	MANAGE_MESSAGES: 1n << 2n,
	EMBED_LINKS: 1n << 3n,
	ATTACH_FILES: 1n << 4n,
	ADD_REACTIONS: 1n << 5n,
	MENTION_EVERYONE: 1n << 6n,
	MANAGE_EMOJIS: 1n << 7n,
	CREATE_POLLS: 1n << 8n,

	CONNECT: 1n << 10n,
	SPEAK: 1n << 11n,
	MUTE_MEMBERS: 1n << 12n,
	DEAFEN_MEMBERS: 1n << 13n,
	TIMEOUT_MEMBERS: 1n << 14n,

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

export type PermissionName = keyof typeof PermissionFlags;
/** A name, a bitmask (also as a decimal string), or several of them. */
export type PermissionInput =
	| PermissionName
	| bigint
	| `${bigint}`
	| Permissions
	| readonly PermissionInput[];

const NAMES = Object.keys(PermissionFlags) as PermissionName[];

/** A set of permissions. Changing one gives you a new set. */
export class Permissions {
	static readonly Flags = PermissionFlags;
	static readonly ALL = NAMES.reduce((all, name) => all | PermissionFlags[name], 0n);

	readonly bits: bigint;

	constructor(...input: PermissionInput[]) {
		this.bits = Permissions.resolve(input);
	}

	static resolve(input: PermissionInput): bigint {
		if (typeof input === 'bigint') return input;
		if (input instanceof Permissions) return input.bits;
		if (typeof input !== 'string') {
			return input.reduce<bigint>((all, one) => all | Permissions.resolve(one), 0n);
		}
		if (/^\d+$/.test(input)) return BigInt(input);
		const flag = PermissionFlags[input as PermissionName];
		if (flag === undefined) throw new TypeError(`There is no permission called ${input}`);
		return flag;
	}

	/** Whether all of these are in it. An administrator has every one. */
	has(...wanted: PermissionInput[]): boolean {
		if (this.bits & PermissionFlags.ADMINISTRATOR) return true;
		const bits = Permissions.resolve(wanted);
		return (this.bits & bits) === bits;
	}
	/** Whether at least one of these is in it. */
	any(...wanted: PermissionInput[]): boolean {
		if (this.bits & PermissionFlags.ADMINISTRATOR) return true;
		return (this.bits & Permissions.resolve(wanted)) !== 0n;
	}
	add(...more: PermissionInput[]): Permissions {
		return new Permissions(this.bits | Permissions.resolve(more));
	}
	remove(...less: PermissionInput[]): Permissions {
		return new Permissions(this.bits & ~Permissions.resolve(less));
	}
	toArray(): PermissionName[] {
		return NAMES.filter((name) => (this.bits & PermissionFlags[name]) !== 0n);
	}
	/** The bitmask as a decimal string, the way Slyng stores it. */
	toString(): string {
		return this.bits.toString();
	}
	toJSON(): string {
		return this.toString();
	}
}
