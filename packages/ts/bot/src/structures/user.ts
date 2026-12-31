import type { Client } from '../client';
import type { MessageOptions } from '../message-options';
import type * as wire from '../wire';
import { Structure } from './base';
import type { TextChannel } from './channel';
import type { Message } from './message';

export type Presence = wire.Presence;

export class User extends Structure {
	/** Their DID. */
	readonly id: string;
	username: string | null = null;
	displayName: string | null = null;
	avatarUrl: string | null = null;
	bio: string | null = null;
	bot = false;
	/** Only the id is known. `fetch()` gets the rest. */
	partial = true;

	/** @internal */
	constructor(client: Client, id: string) {
		super(client);
		this.id = id;
	}

	/** @internal */
	_patch(data: wire.User): this {
		this.username = data.username ?? null;
		this.displayName = data.displayName ?? null;
		this.avatarUrl = data.avatarUrl ?? null;
		this.bio = data.bio ?? null;
		this.bot = data.bot;
		this.partial = false;
		return this;
	}

	/** What to call them: their display name, username or DID. */
	get name(): string {
		return this.displayName || this.username || this.id;
	}

	get presence(): Presence | null {
		return this.client.presences.get(this.id) ?? null;
	}

	fetch(): Promise<User> {
		return this.client.users.fetch(this.id, { force: true });
	}

	/** Their direct messages with the bot. */
	async createDM(): Promise<TextChannel> {
		const known = this.client.channels.cache.find((c) => c.isDirect() && c.recipientId === this.id);
		if (known) return known;
		return this.client._channel(
			await this.client.rpc.call('OpenDirectMessage', { userId: this.id })
		);
	}

	/** Write to them. Unless they wrote first, it waits in their message requests. */
	async send(message: string | MessageOptions): Promise<Message> {
		return (await this.createDM()).send(message);
	}

	/** Mentions them when put in a message. */
	override toString(): string {
		return `<@${this.id}>`;
	}
}
