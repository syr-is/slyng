import type { Client } from '../client';

export abstract class Structure {
	declare readonly client: Client;

	/** @internal */
	constructor(client: Client) {
		// Kept out of console.log, which would print the whole client.
		Object.defineProperty(this, 'client', { value: client });
	}

	/** @internal How it looks now, for comparing after a change. */
	_clone(): this {
		return Object.create(Object.getPrototypeOf(this), Object.getOwnPropertyDescriptors(this));
	}
}

/** Something with a cache that belongs to a server or channel. */
export abstract class Manager {
	declare readonly client: Client;

	/** @internal */
	constructor(client: Client) {
		Object.defineProperty(this, 'client', { value: client });
	}
}

export const date = (iso: string | undefined): Date | null => (iso ? new Date(iso) : null);
