import {
	choicesToWire,
	formToWire,
	valueFromWire,
	type Buildable,
	type CommandChoice,
	type CommandValue,
	type FormData
} from '../builders';
import type { Client } from '../client';
import { SlyngError } from '../errors';
import { bodyToWire, idOf, type MessageOptions, type Ref } from '../message-options';
import { Permissions } from '../permissions';
import type { Request } from '../rpc';
import type * as wire from '../wire';
import { Structure } from './base';
import type { TextChannel } from './channel';
import type { Message } from './message';
import { Role, type Member, type Server } from './server';
import type { User } from './user';

export interface ReplyOptions extends MessageOptions {
	/** Only the person who used it sees the answer. */
	ephemeral?: boolean;
}

/** What someone filled in for a command. */
export class CommandOptions {
	readonly #values: Map<string, CommandValue>;

	/** @internal */
	constructor(
		private readonly interaction: Interaction,
		options: wire.InteractionOption[],
		private readonly subcommand: string | undefined
	) {
		this.#values = new Map(options.map(({ name, value }) => [name, valueFromWire(value)]));
	}

	/** Whatever its type. Null when it was left empty. */
	get(name: string): CommandValue | null {
		return this.#values.get(name) ?? null;
	}
	has(name: string): boolean {
		return this.#values.has(name);
	}
	#typed<T>(name: string, required: boolean | undefined, type: string): T | null {
		const value = this.get(name);
		if (value === null) {
			if (required) throw new TypeError(`The option "${name}" is missing`);
			return null;
		}
		if (typeof value !== type) throw new TypeError(`The option "${name}" is not a ${type}`);
		return value as T;
	}

	getString(name: string, required: true): string;
	getString(name: string, required?: boolean): string | null;
	getString(name: string, required?: boolean) {
		return this.#typed<string>(name, required, 'string');
	}
	getInteger(name: string, required: true): number;
	getInteger(name: string, required?: boolean): number | null;
	getInteger(name: string, required?: boolean) {
		return this.#typed<number>(name, required, 'number');
	}
	getNumber(name: string, required: true): number;
	getNumber(name: string, required?: boolean): number | null;
	getNumber(name: string, required?: boolean) {
		return this.#typed<number>(name, required, 'number');
	}
	getBoolean(name: string, required: true): boolean;
	getBoolean(name: string, required?: boolean): boolean | null;
	getBoolean(name: string, required?: boolean) {
		return this.#typed<boolean>(name, required, 'boolean');
	}
	/** May only have an id yet: `await user.fetch()` gets the rest. */
	getUser(name: string, required: true): User;
	getUser(name: string, required?: boolean): User | null;
	getUser(name: string, required?: boolean) {
		const id = this.#typed<string>(name, required, 'string');
		return id && this.interaction.client._user(id);
	}
	/** Only has an id when the bot can't read that channel. */
	getChannel(name: string, required: true): TextChannel;
	getChannel(name: string, required?: boolean): TextChannel | null;
	getChannel(name: string, required?: boolean) {
		const id = this.#typed<string>(name, required, 'string');
		return id && this.interaction.client._channelById(id);
	}
	/** Only has an id until `server.roles.fetch()` was called. */
	getRole(name: string, required: true): Role;
	getRole(name: string, required?: boolean): Role | null;
	getRole(name: string, required?: boolean) {
		const id = this.#typed<string>(name, required, 'string');
		if (!id) return null;
		return this.interaction.server?.roles.cache.get(id) ?? new Role(this.interaction.client, id);
	}
	getSubcommand(required?: true): string;
	getSubcommand(required: boolean): string | null;
	getSubcommand(required = true) {
		if (required && !this.subcommand) throw new TypeError('This command has no subcommand');
		return this.subcommand ?? null;
	}
}

/** Someone used a command, button, menu or form of the bot. */
export class Interaction extends Structure {
	readonly id: string;
	readonly type: string;
	readonly channelId: string;
	readonly serverId: string | null;
	readonly userId: string;
	readonly createdAt: Date;
	/** What this person may do in the channel. */
	readonly permissions: Permissions;

	/** @internal */
	constructor(client: Client, data: wire.Interaction) {
		super(client);
		this.id = data.id;
		this.type = data.type;
		this.channelId = data.channelId;
		this.serverId = data.serverId ?? null;
		this.userId = data.userId;
		this.createdAt = new Date(data.createdAt);
		this.permissions = new Permissions(BigInt(data.permissions || 0));
	}

	isCommand(): this is CommandInteraction {
		return this.type === 'command';
	}
	isAutocomplete(): this is AutocompleteInteraction {
		return this.type === 'autocomplete';
	}
	isForm(): this is FormInteraction {
		return this.type === 'form';
	}
	/** A button or a menu. */
	isComponent(): this is ComponentInteraction {
		return this.type === 'component';
	}
	isButton(): this is ComponentInteraction {
		return this.isComponent() && this.componentType === 'button';
	}
	isSelect(): this is ComponentInteraction {
		return this.isComponent() && this.componentType === 'select';
	}
	/** Whether it can be answered with a message: everything but autocomplete. */
	isRepliable(): this is RepliableInteraction {
		return !this.isAutocomplete();
	}

	/** May only have an id yet: `await user.fetch()` gets the rest. */
	get user(): User {
		return this.client._user(this.userId);
	}
	get member(): Member | null {
		return this.server?.members.cache.get(this.userId) ?? null;
	}
	get channel(): TextChannel {
		return this.client._channelById(this.channelId);
	}
	/** Null in direct messages. */
	get server(): Server | null {
		return (this.serverId && this.client.servers.cache.get(this.serverId)) || null;
	}
}

export abstract class RepliableInteraction extends Interaction {
	/** It has its answer. */
	replied = false;
	/** An answer was promised with `deferReply()` or `deferUpdate()`. */
	deferred = false;

	/** @internal */
	protected async _respond(
		response: Request<Omit<wire.InteractionResponse, 'interactionId'>>,
		deferred = false
	): Promise<Message | null> {
		if (this.replied || this.deferred) {
			throw new SlyngError(
				'already_answered',
				'This interaction was already answered. Use editReply() or followUp()'
			);
		}
		// Before waiting, so that two answers at once don't both go out.
		this.replied = !deferred;
		this.deferred = deferred;
		try {
			const request = { interactionId: this.id, ...response };
			const { message } = await this.client.rpc.call('RespondToInteraction', request);
			return message ? this.#own(message) : null;
		} catch (error) {
			this.replied = this.deferred = false;
			throw error;
		}
	}
	#own(data: wire.Message): Message {
		const message = this.client._message(data);
		if (message.ephemeral) {
			Object.defineProperty(message, '_interactionId', { value: this.id });
		}
		return message;
	}
	#needsAnswer(): void {
		if (this.replied || this.deferred) return;
		throw new SlyngError('not_answered', 'Answer with reply() or deferReply() first');
	}
	protected async body(message: string | MessageOptions) {
		return bodyToWire(this.client.rpc, this.channelId, message);
	}

	/**
	 * Has to happen within 3 seconds. Files are uploaded first, so call
	 * `deferReply()` before sending big ones.
	 */
	async reply(message: string | ReplyOptions): Promise<Message | null> {
		const ephemeral = typeof message === 'object' && !!message.ephemeral;
		return this._respond({ message: { body: await this.body(message), ephemeral } });
	}
	/** Shows that the bot is working on it, for up to 15 minutes. Then use `editReply()`. */
	async deferReply({ ephemeral = false }: { ephemeral?: boolean } = {}): Promise<void> {
		await this._respond({ defer: { ephemeral } }, true);
	}
	/** Changes the answer, or gives it after `deferReply()`. With `message`, changes a follow-up. */
	async editReply(message: string | (MessageOptions & { message?: Ref })): Promise<Message> {
		this.#needsAnswer();
		const other = typeof message === 'object' ? message.message : undefined;
		const edited = await this.client.rpc.call('EditInteractionMessage', {
			interactionId: this.id,
			messageId: other && idOf(other),
			body: await this.body(message)
		});
		this.replied = true;
		return this.#own(edited);
	}
	/** Another message after the answer. */
	async followUp(message: string | ReplyOptions): Promise<Message> {
		this.#needsAnswer();
		const ephemeral = typeof message === 'object' && !!message.ephemeral;
		const request = {
			interactionId: this.id,
			message: { body: await this.body(message), ephemeral }
		};
		return this.#own(await this.client.rpc.call('SendFollowUp', request));
	}
	/** Deletes the answer, or the follow-up you name. */
	async deleteReply(message?: Ref): Promise<void> {
		this.#needsAnswer();
		const ref = { interactionId: this.id, messageId: message && idOf(message) };
		await this.client.rpc.call('DeleteInteractionMessage', ref);
	}
}

export class CommandInteraction extends RepliableInteraction {
	readonly commandId: string;
	readonly commandName: string;
	readonly options: CommandOptions;

	/** @internal */
	constructor(client: Client, data: wire.Interaction) {
		super(client, data);
		this.commandId = data.commandId ?? '';
		this.commandName = data.commandName ?? '';
		this.options = new CommandOptions(this, data.options, data.subcommand);
	}

	/** Answers with a pop-up form. What comes back is a new interaction. */
	async showForm(form: Buildable<FormData>): Promise<void> {
		await this._respond({ form: formToWire(form) });
	}
}

export class ComponentInteraction extends RepliableInteraction {
	readonly customId: string;
	/** What was picked in a menu. */
	readonly values: string[];
	/** The message with the button or menu. */
	readonly message: Message | null;

	/** @internal */
	constructor(client: Client, data: wire.Interaction) {
		super(client, data);
		this.customId = data.customId ?? '';
		this.values = data.values;
		this.message = data.message ? client._message(data.message) : null;
	}

	get componentType(): 'button' | 'select' {
		const used = this.message?.components
			.flatMap((row) => row.components)
			.find((component) => component.customId === this.customId);
		return (used ? used.type === 'select' : this.values.length > 0) ? 'select' : 'button';
	}

	/** Changes the message with the button instead of sending a new one. */
	async update(message: string | MessageOptions): Promise<Message | null> {
		return this._respond({ update: { body: await this.body(message) } });
	}
	/** Nothing to say, or not yet: `editReply()` then changes the message with the button. */
	async deferUpdate(): Promise<void> {
		await this._respond({ deferUpdate: {} }, true);
	}
	/** Answers with a pop-up form. What comes back is a new interaction. */
	async showForm(form: Buildable<FormData>): Promise<void> {
		await this._respond({ form: formToWire(form) });
	}
}

export class FormInteraction extends RepliableInteraction {
	readonly customId: string;
	/** The answers, by the `customId` of their field. */
	readonly fields: ReadonlyMap<string, string>;
	/** The message whose button opened the form. */
	readonly message: Message | null;

	/** @internal */
	constructor(client: Client, data: wire.Interaction) {
		super(client, data);
		this.customId = data.customId ?? '';
		this.fields = new Map(Object.entries(data.fields));
		this.message = data.message ? client._message(data.message) : null;
	}

	/** Changes the message whose button opened the form. */
	async update(message: string | MessageOptions): Promise<Message | null> {
		return this._respond({ update: { body: await this.body(message) } });
	}
}

/** Someone is typing an option and wants suggestions. */
export class AutocompleteInteraction extends Interaction {
	readonly commandId: string;
	readonly commandName: string;
	readonly options: CommandOptions;
	/** The option being typed, and what it says so far. */
	readonly focused: { name: string; value: string };

	/** @internal */
	constructor(client: Client, data: wire.Interaction) {
		super(client, data);
		this.commandId = data.commandId ?? '';
		this.commandName = data.commandName ?? '';
		this.options = new CommandOptions(this, data.options, data.subcommand);
		const name = data.focused ?? '';
		this.focused = { name, value: String(this.options.get(name) ?? '') };
	}

	/** Up to 25 of them. */
	async respond(choices: CommandChoice[]): Promise<void> {
		await this.client.rpc.call('RespondToInteraction', {
			interactionId: this.id,
			choices: { items: choicesToWire(choices) }
		});
	}
}

export type AnyInteraction =
	| CommandInteraction
	| ComponentInteraction
	| FormInteraction
	| AutocompleteInteraction;

/** @internal */
export function interactionFrom(client: Client, data: wire.Interaction): AnyInteraction | null {
	if (data.type === 'command') return new CommandInteraction(client, data);
	if (data.type === 'component') return new ComponentInteraction(client, data);
	if (data.type === 'form') return new FormInteraction(client, data);
	if (data.type === 'autocomplete') return new AutocompleteInteraction(client, data);
	return null;
}
