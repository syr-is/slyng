import { PermissionFlags } from './tables';

export { PermissionFlags };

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
