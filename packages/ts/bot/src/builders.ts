import { Permissions, type PermissionInput } from './permissions';
import type { Request } from './rpc';
import type * as wire from './wire';

/** Runs the callback on a new builder, or takes one that is ready. */
export type Build<B> = B | ((builder: B) => B);
const build = <B>(make: () => B, input: Build<B>): B =>
	typeof input === 'function' ? (input as (builder: B) => B)(make()) : input;

const need = (ok: unknown, message: string) => {
	if (!ok) throw new TypeError(message);
};

/** Anything with a `toJSON` that gives `T`, or `T` itself. */
export type Buildable<T> = T | { toJSON(): T };
export const plain = <T>(input: Buildable<T>): T =>
	typeof (input as { toJSON?: unknown }).toJSON === 'function'
		? (input as { toJSON(): T }).toJSON()
		: (input as T);

// ── Commands ───────────────────────────────────────────────────────────────

export type CommandValue = string | number | boolean;
export interface CommandChoice<T extends CommandValue = CommandValue> {
	name: string;
	value: T;
}
export type OptionType =
	| 'string'
	| 'integer'
	| 'number'
	| 'boolean'
	| 'user'
	| 'channel'
	| 'role'
	| 'subcommand';
export interface CommandOptionData {
	type: OptionType;
	name: string;
	description: string;
	required?: boolean;
	choices?: CommandChoice[];
	autocomplete?: boolean;
	/** The lowest number, or the shortest text. */
	min?: number;
	/** The highest number, or the longest text. */
	max?: number;
	/** Only for a subcommand. */
	options?: CommandOptionData[];
}
export interface CommandData {
	name: string;
	description: string;
	options?: CommandOptionData[];
	/** Who may use it. Everyone, when left out. */
	requiredPermissions?: PermissionInput;
	/**
	 * What the bot itself can't do it without. Where it lacks one of these,
	 * people get told so and the bot never hears of it.
	 */
	botPermissions?: PermissionInput;
	/** Whether it also works in a direct message with the bot. True unless you say so. */
	directMessages?: boolean;
}

abstract class Described {
	protected name = '';
	protected description = '';

	setName(name: string): this {
		this.name = name;
		return this;
	}
	setDescription(description: string): this {
		this.description = description;
		return this;
	}
	protected describe(kind: string): { name: string; description: string } {
		const { name, description } = this;
		need(
			/^[a-z0-9_-]{1,32}$/.test(name),
			`${kind} name "${name}" may only have lowercase letters, numbers, - and _, up to 32`
		);
		need(description.trim(), `${kind} "${name}" needs a description`);
		return { name, description };
	}
}

export class OptionBuilder<T extends CommandValue = CommandValue> extends Described {
	#more: Pick<CommandOptionData, 'required' | 'choices' | 'autocomplete' | 'min' | 'max'> = {};

	constructor(readonly type: Exclude<OptionType, 'subcommand'>) {
		super();
	}
	setRequired(required = true): this {
		this.#more.required = required;
		return this;
	}
	addChoices(...choices: CommandChoice<T>[]): this {
		(this.#more.choices ??= []).push(...choices);
		return this;
	}
	/** Asks the bot for choices while someone types. Answer with `interaction.respond()`. */
	setAutocomplete(autocomplete = true): this {
		this.#more.autocomplete = autocomplete;
		return this;
	}
	setMinValue(min: number): this {
		this.#more.min = min;
		return this;
	}
	setMaxValue(max: number): this {
		this.#more.max = max;
		return this;
	}
	setMinLength(min: number): this {
		return this.setMinValue(min);
	}
	setMaxLength(max: number): this {
		return this.setMaxValue(max);
	}
	toJSON(): CommandOptionData {
		return { type: this.type, ...this.describe('Option'), ...this.#more };
	}
}

abstract class WithOptions extends Described {
	protected options: { toJSON(): CommandOptionData }[] = [];

	addOption(option: { toJSON(): CommandOptionData }): this {
		this.options.push(option);
		return this;
	}
	#add<T extends CommandValue>(type: OptionBuilder['type'], input: Build<OptionBuilder<T>>): this {
		return this.addOption(build(() => new OptionBuilder<T>(type), input));
	}
	addStringOption(option: Build<OptionBuilder<string>>): this {
		return this.#add('string', option);
	}
	addIntegerOption(option: Build<OptionBuilder<number>>): this {
		return this.#add('integer', option);
	}
	addNumberOption(option: Build<OptionBuilder<number>>): this {
		return this.#add('number', option);
	}
	addBooleanOption(option: Build<OptionBuilder<boolean>>): this {
		return this.#add('boolean', option);
	}
	addUserOption(option: Build<OptionBuilder<string>>): this {
		return this.#add('user', option);
	}
	addChannelOption(option: Build<OptionBuilder<string>>): this {
		return this.#add('channel', option);
	}
	addRoleOption(option: Build<OptionBuilder<string>>): this {
		return this.#add('role', option);
	}
}

export class SubcommandBuilder extends WithOptions {
	toJSON(): CommandOptionData {
		const options = this.options.map((o) => o.toJSON());
		return { type: 'subcommand', ...this.describe('Subcommand'), options };
	}
}

export class CommandBuilder extends WithOptions {
	#more: Pick<CommandData, 'requiredPermissions' | 'botPermissions' | 'directMessages'> = {};

	addSubcommand(subcommand: Build<SubcommandBuilder>): this {
		return this.addOption(build(() => new SubcommandBuilder(), subcommand));
	}
	/** Only people with all of these can use it. */
	setRequiredPermissions(...permissions: PermissionInput[]): this {
		this.#more.requiredPermissions = permissions;
		return this;
	}
	/** What the bot itself needs for it. Without all of these, using it is refused. */
	setBotPermissions(...permissions: PermissionInput[]): this {
		this.#more.botPermissions = permissions;
		return this;
	}
	setDirectMessages(allowed: boolean): this {
		this.#more.directMessages = allowed;
		return this;
	}
	toJSON(): CommandData {
		const options = this.options.map((o) => o.toJSON());
		return { ...this.describe('Command'), options, ...this.#more };
	}
}

const valueToWire = (value: CommandValue): Request<wire.OptionValue> =>
	typeof value === 'string'
		? { text: value }
		: typeof value === 'number'
			? { number: value }
			: { boolean: value };
export const valueFromWire = (value: wire.OptionValue | null): CommandValue =>
	value?.text ?? value?.number ?? value?.boolean ?? '';
export const choicesToWire = (choices: readonly CommandChoice[]): Request<wire.CommandChoice>[] =>
	choices.map(({ name, value }) => ({ name, value: valueToWire(value) }));

const optionToWire = (option: CommandOptionData): Request<wire.CommandOption> => ({
	...option,
	choices: choicesToWire(option.choices ?? []),
	options: option.options?.map((o) => optionToWire(plain(o)))
});
export function commandToWire(input: Buildable<CommandData>): Request<wire.Command> {
	const { name, description, options, directMessages = true, ...more } = plain(input);
	const bits = (input?: PermissionInput) =>
		input === undefined ? undefined : Permissions.resolve(input).toString();
	return {
		name,
		description,
		options: options?.map((o) => optionToWire(plain(o))),
		requiredPermissions: bits(more.requiredPermissions),
		botPermissions: bits(more.botPermissions),
		directMessages
	};
}

// ── Embeds ─────────────────────────────────────────────────────────────────

export interface EmbedField {
	name: string;
	value: string;
	inline?: boolean;
}
export interface EmbedData {
	title?: string;
	description?: string;
	url?: string;
	/** `#rrggbb`, or a number such as `0x5865f2`. */
	color?: string | number;
	thumbnailUrl?: string;
	imageUrl?: string;
	authorName?: string;
	authorIconUrl?: string;
	footer?: string;
	timestamp?: Date | string | number;
	fields?: EmbedField[];
}

export class EmbedBuilder {
	#data: EmbedData;

	constructor(data: EmbedData = {}) {
		this.#data = { ...data, fields: [...(data.fields ?? [])] };
	}
	#set(data: EmbedData): this {
		Object.assign(this.#data, data);
		return this;
	}
	setTitle(title: string): this {
		return this.#set({ title });
	}
	setDescription(description: string): this {
		return this.#set({ description });
	}
	setUrl(url: string): this {
		return this.#set({ url });
	}
	setColor(color: string | number): this {
		return this.#set({ color });
	}
	setThumbnail(thumbnailUrl: string): this {
		return this.#set({ thumbnailUrl });
	}
	setImage(imageUrl: string): this {
		return this.#set({ imageUrl });
	}
	setAuthor({ name, iconUrl }: { name: string; iconUrl?: string }): this {
		return this.#set({ authorName: name, authorIconUrl: iconUrl });
	}
	setFooter(footer: string): this {
		return this.#set({ footer });
	}
	setTimestamp(timestamp: Date | string | number = new Date()): this {
		return this.#set({ timestamp });
	}
	addFields(...fields: EmbedField[]): this {
		this.#data.fields!.push(...fields);
		return this;
	}
	toJSON(): EmbedData {
		return { ...this.#data, fields: [...this.#data.fields!] };
	}
}

export function embedToWire(input: Buildable<EmbedData>): Request<wire.Embed> {
	const { color, timestamp, ...rest } = plain(input);
	return {
		...rest,
		color: typeof color === 'number' ? `#${color.toString(16).padStart(6, '0')}` : color,
		timestamp: timestamp === undefined ? undefined : new Date(timestamp).toISOString()
	};
}

// ── Buttons and menus ──────────────────────────────────────────────────────

export type ButtonStyle = 'primary' | 'secondary' | 'success' | 'danger' | 'link';
export interface ButtonData {
	type: 'button';
	/** Comes back in the interaction. Every button has one, except links. */
	customId?: string;
	label?: string;
	style?: ButtonStyle;
	/** Only for the style `link`. */
	url?: string;
	emoji?: string;
	disabled?: boolean;
}
export interface SelectOption {
	label: string;
	value: string;
	description?: string;
	emoji?: string;
	selected?: boolean;
}
export interface SelectData {
	type: 'select';
	customId: string;
	placeholder?: string;
	options: SelectOption[];
	/** How many have to be picked. One, when left out. */
	minValues?: number;
	maxValues?: number;
	disabled?: boolean;
}
export type ComponentData = ButtonData | SelectData;

export class ButtonBuilder {
	#data: ButtonData;

	constructor(data: Omit<ButtonData, 'type'> = {}) {
		this.#data = { ...data, type: 'button' };
	}
	#set(data: Partial<ButtonData>): this {
		Object.assign(this.#data, data);
		return this;
	}
	setCustomId(customId: string): this {
		return this.#set({ customId });
	}
	setLabel(label: string): this {
		return this.#set({ label });
	}
	setStyle(style: ButtonStyle): this {
		return this.#set({ style });
	}
	/** Makes it a link. */
	setUrl(url: string): this {
		return this.#set({ url, style: 'link' });
	}
	setEmoji(emoji: string): this {
		return this.#set({ emoji });
	}
	setDisabled(disabled = true): this {
		return this.#set({ disabled });
	}
	toJSON(): ButtonData {
		const { label, emoji, style, url, customId } = this.#data;
		need(label || emoji, 'A button needs a label or an emoji');
		need(
			style === 'link' ? url && !customId : customId && !url,
			'A link button needs a url, any other a customId'
		);
		return { ...this.#data };
	}
}

export class SelectBuilder {
	#data: SelectData;

	constructor(data: Partial<Omit<SelectData, 'type'>> = {}) {
		this.#data = { customId: '', ...data, options: [...(data.options ?? [])], type: 'select' };
	}
	#set(data: Partial<SelectData>): this {
		Object.assign(this.#data, data);
		return this;
	}
	setCustomId(customId: string): this {
		return this.#set({ customId });
	}
	setPlaceholder(placeholder: string): this {
		return this.#set({ placeholder });
	}
	addOptions(...options: SelectOption[]): this {
		this.#data.options.push(...options);
		return this;
	}
	setMinValues(minValues: number): this {
		return this.#set({ minValues });
	}
	setMaxValues(maxValues: number): this {
		return this.#set({ maxValues });
	}
	setDisabled(disabled = true): this {
		return this.#set({ disabled });
	}
	toJSON(): SelectData {
		need(this.#data.customId, 'A menu needs a customId');
		need(this.#data.options.length, 'A menu needs at least one option');
		return { ...this.#data, options: [...this.#data.options] };
	}
}

export interface RowData {
	components: Buildable<ComponentData>[];
}

/** One line of buttons and menus under a message. */
export class RowBuilder {
	#components: Buildable<ComponentData>[];

	constructor(...components: Buildable<ComponentData>[]) {
		this.#components = components;
	}
	addComponents(...components: Buildable<ComponentData>[]): this {
		this.#components.push(...components);
		return this;
	}
	toJSON(): RowData {
		return { components: this.#components.map(plain) };
	}
}

export const rowToWire = (input: Buildable<RowData>): Request<wire.ComponentRow> => ({
	components: plain(input).components.map(plain)
});

// ── Forms ──────────────────────────────────────────────────────────────────

export interface FormField {
	/** What the answer is called in `interaction.fields`. */
	customId: string;
	label: string;
	/** One line or several. `short` when left out. */
	style?: 'short' | 'paragraph';
	placeholder?: string;
	/** Already filled in. */
	value?: string;
	/** True unless you say so. */
	required?: boolean;
	minLength?: number;
	maxLength?: number;
}
export interface FormData {
	customId: string;
	title: string;
	fields: FormField[];
}

export class FormBuilder {
	#data: FormData;

	constructor(data: Partial<FormData> = {}) {
		this.#data = { customId: '', title: '', ...data, fields: [...(data.fields ?? [])] };
	}
	setCustomId(customId: string): this {
		this.#data.customId = customId;
		return this;
	}
	setTitle(title: string): this {
		this.#data.title = title;
		return this;
	}
	addFields(...fields: FormField[]): this {
		this.#data.fields.push(...fields);
		return this;
	}
	toJSON(): FormData {
		need(this.#data.customId, 'A form needs a customId');
		need(this.#data.title.trim(), 'A form needs a title');
		need(this.#data.fields.length, 'A form needs at least one field');
		return { ...this.#data, fields: [...this.#data.fields] };
	}
}

export function formToWire(input: Buildable<FormData>): Request<wire.Form> {
	const { customId, title, fields } = plain(input);
	return {
		customId,
		title,
		fields: fields.map((f) => ({ ...f, style: f.style ?? 'short', required: f.required ?? true }))
	};
}
