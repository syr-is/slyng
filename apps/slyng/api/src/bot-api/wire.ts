import type { CommandValue } from '@slyng/types';

/**
 * Between the JSON of the HTTP API and the messages in bot.proto. Most fields
 * have the same name on both sides and go through untouched; what isn't in the
 * proto is left out when it is encoded.
 */
export type Fields = Record<string, unknown>;

export const list = (value: unknown): Fields[] => (Array.isArray(value) ? value : []);
export const items = (value: unknown) => ({ items: list(value) });

// ── To the bot ──────────────────────────────────────────────────────────────

const toValue = (value: unknown) =>
	typeof value === 'number'
		? { number: value }
		: typeof value === 'boolean'
			? { boolean: value }
			: { text: String(value) };

const toOption = (option: Fields): Fields => ({
	...option,
	choices: list(option.choices).map((c) => ({ ...c, value: toValue(c.value) })),
	options: list(option.options).map(toOption)
});

export const toCommand = (command: Fields): Fields => ({
	...command,
	options: list(command.options).map(toOption)
});

export const toRole = (role: Fields): Fields => ({
	...role,
	// Older roles only have the one mask.
	permissions_allow: role.permissions_allow ?? role.permissions ?? '0',
	permissions_deny: role.permissions_deny ?? '0'
});

export const toInteraction = (interaction: Fields): Fields => ({
	...interaction,
	options: list(interaction.options).map((o) => ({ ...o, value: toValue(o.value) }))
});

export const toUser = (id: unknown, profile: Fields = {}): Fields => ({
	id,
	username: profile.username,
	display_name: profile.display_name,
	avatar_url: profile.avatar_url,
	bio: profile.bio,
	bot: !!profile.bot
});

// ── From the bot ────────────────────────────────────────────────────────────

const fromValue = (value: unknown): CommandValue | undefined => {
	const { text, number, boolean } = (value ?? {}) as Fields;
	return (text ?? number ?? boolean) as CommandValue | undefined;
};

export const fromChoices = (choices: unknown) =>
	list(choices).map(({ name, value }) => ({ name, value: fromValue(value) }));

const fromOption = (option: Fields): Fields => ({
	...option,
	choices: fromChoices(option.choices),
	options: list(option.options).map(fromOption)
});

export const fromCommand = (command: Fields): Fields => ({
	name: command.name,
	description: command.description,
	options: list(command.options).map(fromOption),
	required_permissions: command.required_permissions,
	bot_permissions: command.bot_permissions,
	direct_messages: !!command.direct_messages
});

/** A list that is empty wasn't sent, unless the bot says to clear it. */
const part = (value: unknown, clear?: unknown) =>
	clear ? [] : list(value).length ? list(value) : undefined;

export const fromParts = (body: Fields): Fields => ({
	content: body.content,
	embeds: part(body.embeds, body.clear_embeds),
	components: part(body.components, body.clear_components)
});

export const fromBody = (body: unknown): Fields => {
	const fields = (body ?? {}) as Fields;
	return {
		...fromParts(fields),
		reply_to: part(fields.reply_to),
		attachments: part(fields.attachments)
	};
};

/** The oneof of an `InteractionResponse`, as the HTTP body it stands for. */
export function fromResponse(request: Fields): Fields {
	const type = request.response as string | undefined;
	const given = (type ? request[type] : {}) as Fields;
	switch (type) {
		case 'message':
			return { type, body: fromBody(given.body), ephemeral: !!given.ephemeral };
		case 'defer':
			return { type, ephemeral: !!given.ephemeral };
		case 'update':
			return { type, body: fromBody(given.body) };
		case 'form':
			return {
				type,
				form: {
					...given,
					fields: list(given.fields).map((f) => ({ ...f, required: !!f.required }))
				}
			};
		case 'choices':
			return { type, choices: fromChoices(given.items) };
		default:
			return { type };
	}
}
