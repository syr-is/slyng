import { z } from 'zod';
import { AttachmentSchema, type Message } from './generated.js';
import { PermissionBitsSchema } from './integrations.js';

/** What a bot can put under a message and what comes back when it's used. */

export const COMMANDS_PER_SCOPE = 100;
export const MAX_EMBEDS = 10;
/** A bot answers or defers within this. */
export const INTERACTION_ANSWER_MS = 3_000;
/** After deferring or answering, it can go on for this long. */
export const INTERACTION_LIFE_MS = 15 * 60_000;
/** Ids of messages only one person sees. They are never stored. */
export const PRIVATE_MESSAGE = 'private:';

const distinct =
	<T>(key: (item: T) => string) =>
	(items: T[]) =>
		new Set(items.map(key)).size === items.length;
const byName = distinct((o: { name: string }) => o.name);
const SAME_NAME = 'Two have the same name';

const customId = z.string().min(1).max(100);
const commandName = z
	.string()
	.regex(/^[a-z0-9_-]{1,32}$/, 'Use lowercase letters, numbers, - and _, up to 32');
const description = z.string().trim().min(1).max(100);
const httpUrl = z.url({ protocol: /^https?$/ }).max(2048);

export const CommandValueSchema = z.union([z.string().max(6000), z.number(), z.boolean()]);
export type CommandValue = z.infer<typeof CommandValueSchema>;

export const CommandChoiceSchema = z.object({
	name: z.string().trim().min(1).max(100),
	value: CommandValueSchema
});
export type CommandChoice = z.infer<typeof CommandChoiceSchema>;

const optionFields = {
	name: commandName,
	description,
	required: z.boolean().default(false),
	choices: z.array(CommandChoiceSchema).max(25).default([]),
	autocomplete: z.boolean().default(false),
	min: z.number().optional(),
	max: z.number().optional()
};
export const ValueOptionSchema = z
	.object({
		type: z.enum(['string', 'integer', 'number', 'boolean', 'user', 'channel', 'role']),
		...optionFields
	})
	.refine((o) => (o.min ?? -Infinity) <= (o.max ?? Infinity), 'min is above max');
export type ValueOption = z.infer<typeof ValueOptionSchema>;

export const SubcommandSchema = z.object({
	type: z.literal('subcommand'),
	name: commandName,
	description,
	options: z.array(ValueOptionSchema).max(25).refine(byName, SAME_NAME).default([])
});
export const CommandOptionSchema = z.union([ValueOptionSchema, SubcommandSchema]);
export type CommandOption = z.infer<typeof CommandOptionSchema>;

export const CommandInputSchema = z.object({
	name: commandName,
	description,
	options: z.array(CommandOptionSchema).max(25).refine(byName, SAME_NAME).default([]),
	/** Permission bitmask someone needs. Absent: everyone. */
	required_permissions: PermissionBitsSchema.optional(),
	/** What the bot itself needs to carry it out, as a bitmask. */
	bot_permissions: PermissionBitsSchema.optional(),
	direct_messages: z.boolean().default(true)
});
export type CommandInput = z.infer<typeof CommandInputSchema>;

/** Body of `PUT /commands` and `PUT /servers/:serverId/commands`. Replaces them all. */
export const SetCommandsSchema = z.object({
	commands: z.array(CommandInputSchema).max(COMMANDS_PER_SCOPE).refine(byName, SAME_NAME)
});

export type Command = CommandInput & { id: string; server_id?: string };
/** `GET /channels/:channelId/commands`: what this person can use here. */
export type AvailableCommand = Command & { bot_did: string };

export const SelectOptionInputSchema = z.object({
	label: z.string().trim().min(1).max(100),
	value: z.string().min(1).max(100),
	description: z.string().max(100).optional(),
	emoji: z.string().max(32).optional(),
	selected: z.boolean().default(false)
});

/** Strict where a bot sends one. What's stored has the looser shape in `Message`. */
export const ComponentInputSchema = z.discriminatedUnion('type', [
	z
		.object({
			type: z.literal('button'),
			custom_id: customId.optional(),
			label: z.string().max(80).optional(),
			style: z.enum(['primary', 'secondary', 'success', 'danger', 'link']).default('secondary'),
			url: httpUrl.optional(),
			emoji: z.string().max(32).optional(),
			disabled: z.boolean().default(false)
		})
		.refine((b) => !!(b.label || b.emoji), 'A button needs a label or an emoji')
		.refine(
			(b) => (b.style === 'link' ? !!b.url && !b.custom_id : !!b.custom_id && !b.url),
			'A link button needs a url, any other a custom_id'
		),
	z
		.object({
			type: z.literal('select'),
			custom_id: customId,
			placeholder: z.string().max(150).optional(),
			options: z
				.array(SelectOptionInputSchema)
				.min(1)
				.max(25)
				.refine(
					distinct((o: { value: string }) => o.value),
					'Two options have the same value'
				),
			min_values: z.number().int().min(0).max(25).default(1),
			max_values: z.number().int().min(1).max(25).default(1),
			disabled: z.boolean().default(false)
		})
		.refine(
			(m) => m.min_values <= m.max_values && m.max_values <= m.options.length,
			'min_values and max_values have to fit the options'
		)
]);
export type ComponentInput = z.infer<typeof ComponentInputSchema>;

export const ComponentRowInputSchema = z.object({
	components: z
		.array(ComponentInputSchema)
		.min(1)
		.max(5)
		.refine(
			(all) => all.length === 1 || all.every((c) => c.type === 'button'),
			'A menu needs a row to itself'
		)
});
export const ComponentsInputSchema = z
	.array(ComponentRowInputSchema)
	.max(5)
	.refine((rows) => {
		const ids = rows.flatMap((r) => r.components.flatMap((c) => c.custom_id ?? []));
		return new Set(ids).size === ids.length;
	}, 'Two have the same custom_id');

export const EmbedInputSchema = z.object({
	title: z.string().max(256).optional(),
	description: z.string().max(4096).optional(),
	url: httpUrl.optional(),
	color: z
		.string()
		.regex(/^#[0-9a-f]{6}$/i)
		.optional(),
	thumbnail_url: httpUrl.optional(),
	image_url: httpUrl.optional(),
	author_name: z.string().max(256).optional(),
	author_icon_url: httpUrl.optional(),
	footer: z.string().max(2048).optional(),
	timestamp: z.iso.datetime({ offset: true }).optional(),
	fields: z
		.array(
			z.object({
				name: z.string().min(1).max(256),
				value: z.string().min(1).max(1024),
				inline: z.boolean().default(false)
			})
		)
		.max(25)
		.default([])
});
export type EmbedInput = z.infer<typeof EmbedInputSchema>;

/** What only bots may add to a message. */
export const BotMessagePartsSchema = z.object({
	embeds: z.array(EmbedInputSchema).max(MAX_EMBEDS).optional(),
	components: ComponentsInputSchema.optional()
});
export type BotMessageParts = z.infer<typeof BotMessagePartsSchema>;

export const FormFieldSchema = z
	.object({
		custom_id: customId,
		label: z.string().trim().min(1).max(45),
		style: z.enum(['short', 'paragraph']).default('short'),
		placeholder: z.string().max(100).optional(),
		value: z.string().max(4000).optional(),
		required: z.boolean().default(true),
		min_length: z.number().int().min(0).max(4000).optional(),
		max_length: z.number().int().min(1).max(4000).optional()
	})
	.refine((f) => (f.min_length ?? 0) <= (f.max_length ?? 4000), 'min_length is above max_length');
export type FormField = z.infer<typeof FormFieldSchema>;
export const FormSchema = z.object({
	custom_id: customId,
	title: z.string().trim().min(1).max(45),
	fields: z
		.array(FormFieldSchema)
		.min(1)
		.max(5)
		.refine(
			distinct((f: { custom_id: string }) => f.custom_id),
			'Two have the same custom_id'
		)
});
export type Form = z.infer<typeof FormSchema>;

const chosen = z.array(z.object({ name: commandName, value: CommandValueSchema })).max(25);

/** Body of `POST /channels/:channelId/interactions`, from a person. Answers `{ id }`. */
export const InteractionInputSchema = z.discriminatedUnion('type', [
	z.object({
		type: z.literal('command'),
		command_id: z.string(),
		subcommand: commandName.optional(),
		options: chosen.default([])
	}),
	z.object({
		type: z.literal('autocomplete'),
		command_id: z.string(),
		subcommand: commandName.optional(),
		options: chosen.default([]),
		focused: commandName
	}),
	z.object({
		type: z.literal('component'),
		message_id: z.string(),
		custom_id: customId,
		values: z.array(z.string().max(100)).max(25).default([])
	}),
	z.object({
		type: z.literal('form'),
		/** The interaction the form was the answer to. */
		interaction_id: z.string(),
		fields: z.record(customId, z.string().max(4000))
	})
]);
export type InteractionInput = z.infer<typeof InteractionInputSchema>;

/** `WsOp.INTERACTION_CREATE`, to the bot only. */
export interface Interaction {
	id: string;
	type: InteractionInput['type'];
	channel_id: string;
	server_id?: string;
	user_id: string;
	created_at: string;
	permissions?: string;
	command_id?: string;
	command_name?: string;
	subcommand?: string;
	options: { name: string; value: CommandValue }[];
	focused?: string;
	custom_id?: string;
	values: string[];
	message?: Message;
	fields: Record<string, string>;
}

const messageBody = z.object({
	content: z.string().max(4000).optional(),
	reply_to: z.array(z.string()).max(5).optional(),
	attachments: z.array(AttachmentSchema).max(10).optional(),
	...BotMessagePartsSchema.shape
});
export type InteractionMessageBody = z.infer<typeof messageBody>;

/** Body of `POST /interactions/:id/respond`, from the bot. Once per interaction. */
export const InteractionResponseSchema = z.discriminatedUnion('type', [
	z.object({
		type: z.literal('message'),
		body: messageBody,
		ephemeral: z.boolean().default(false)
	}),
	z.object({ type: z.literal('defer'), ephemeral: z.boolean().default(false) }),
	z.object({ type: z.literal('update'), body: messageBody }),
	z.object({ type: z.literal('defer_update') }),
	z.object({ type: z.literal('form'), form: FormSchema }),
	z.object({ type: z.literal('choices'), choices: z.array(CommandChoiceSchema).max(25) })
]);
export type InteractionResponse = z.infer<typeof InteractionResponseSchema>;

/** Body of `POST /interactions/:id/messages`. */
export const FollowUpSchema = z.object({
	body: messageBody,
	ephemeral: z.boolean().default(false)
});
/** Body of `PATCH /interactions/:id/messages/:messageId`; `@original` is the first answer. */
export const EditInteractionMessageSchema = z.object({ body: messageBody });

/**
 * `WsOp.INTERACTION_UPDATE`, to the person who used it. Ordinary answers also
 * arrive as MESSAGE_CREATE and MESSAGE_UPDATE like any other message.
 */
export type InteractionUpdate = { id: string; channel_id: string } & (
	| { status: 'answered' }
	| { status: 'deferred' }
	| { status: 'failed' }
	| { status: 'form'; form: Form; bot_did: string }
	| { status: 'choices'; choices: CommandChoice[] }
	/** A private reply: new, changed or taken away. */
	| { status: 'private'; message: Message }
	| { status: 'private_deleted'; message_id: string }
);
