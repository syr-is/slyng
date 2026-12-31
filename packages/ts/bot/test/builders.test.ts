import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	ComponentsInputSchema,
	EmbedInputSchema,
	FormSchema,
	SetCommandsSchema
} from '../../types/src/interactions';
import { Permissions as SlyngPermissions } from '../../types/src/permission';
import { commandToWire, embedToWire, formToWire, rowToWire } from '../src/builders';
import {
	ButtonBuilder,
	CommandBuilder,
	EmbedBuilder,
	FormBuilder,
	PermissionFlags,
	Permissions,
	RowBuilder,
	SelectBuilder
} from '../src/index';

/** What the server makes of it, to check against its own rules. */
function snake(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(snake);
	if (!value || typeof value !== 'object') return value;
	return Object.fromEntries(
		Object.entries(value).map(([key, v]) => [
			key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`),
			snake(v)
		])
	);
}

describe('commands', () => {
	const command = new CommandBuilder()
		.setName('play')
		.setDescription('Play a song')
		.setRequiredPermissions('CONNECT', 'SPEAK')
		.setBotPermissions('EMBED_LINKS')
		.addStringOption((o) =>
			o.setName('song').setDescription('Which one').setRequired().setAutocomplete().setMaxLength(80)
		)
		.addIntegerOption((o) =>
			o.setName('volume').setDescription('How loud').addChoices({ name: 'Loud', value: 100 })
		);

	it('become what the server expects', () => {
		expect(commandToWire(command)).toMatchObject({
			name: 'play',
			directMessages: true,
			requiredPermissions: String((1 << 10) | (1 << 11)),
			botPermissions: String(1 << 3),
			options: [
				{ type: 'string', name: 'song', required: true, autocomplete: true, max: 80 },
				{ type: 'integer', name: 'volume', choices: [{ name: 'Loud', value: { number: 100 } }] }
			]
		});
	});
	it('can have subcommands, and be plain objects', () => {
		const list = new CommandBuilder()
			.setName('list')
			.setDescription('Lists')
			.addSubcommand((s) =>
				s
					.setName('add')
					.setDescription('Add one')
					.addUserOption((o) => o.setName('who').setDescription('Who'))
			);
		const { options, ...wire } = commandToWire(list);
		const input = { ...wire, options: options!.map(({ choices: _, ...o }) => o) };
		expect(() => SetCommandsSchema.parse({ commands: [snake(input)] })).not.toThrow();
		expect(options![0]!.options![0]).toMatchObject({ type: 'user', name: 'who' });
		expect(
			commandToWire({ name: 'ping', description: 'Pong', directMessages: false }).directMessages
		).toBe(false);
	});
	it('complain about what the server would refuse', () => {
		expect(() => new CommandBuilder().setName('Play It').toJSON()).toThrow(/lowercase/);
		expect(() => new CommandBuilder().setName('play').toJSON()).toThrow(/description/);
	});
});

describe('embeds, buttons, menus and forms', () => {
	it('pass the rules of the server', () => {
		const embed = new EmbedBuilder()
			.setTitle('Now playing')
			.setColor(0xff00)
			.setAuthor({ name: 'Radio', iconUrl: 'https://slyng.test/a.png' })
			.setTimestamp(0)
			.addFields({ name: 'By', value: 'Someone', inline: true });
		expect(embedToWire(embed)).toMatchObject({
			color: '#00ff00',
			authorName: 'Radio',
			timestamp: '1970-01-01T00:00:00.000Z'
		});
		EmbedInputSchema.parse(snake(embedToWire(embed)));

		const rows = [
			new RowBuilder(
				new ButtonBuilder().setCustomId('stop').setLabel('Stop').setStyle('danger'),
				new ButtonBuilder().setUrl('https://slyng.test').setEmoji('🔗')
			),
			new RowBuilder().addComponents(
				new SelectBuilder()
					.setCustomId('pick')
					.setPlaceholder('Pick one')
					.addOptions({ label: 'One', value: '1' }, { label: 'Two', value: '2' })
					.setMaxValues(2)
			)
		];
		ComponentsInputSchema.parse(snake(rows.map(rowToWire)));

		const form = new FormBuilder()
			.setCustomId('report')
			.setTitle('Report')
			.addFields({ customId: 'why', label: 'Why?', style: 'paragraph', maxLength: 500 });
		expect(FormSchema.parse(snake(formToWire(form))).fields[0]).toMatchObject({ required: true });
	});
	it('complain when something is missing', () => {
		expect(() => new ButtonBuilder().setCustomId('x').toJSON()).toThrow(/label/);
		expect(() => new ButtonBuilder().setLabel('x').toJSON()).toThrow(/customId/);
		expect(() => new SelectBuilder().setCustomId('x').toJSON()).toThrow(/option/);
		expect(() => new FormBuilder().setCustomId('x').setTitle('x').toJSON()).toThrow(/field/);
	});
});

describe('permissions', () => {
	it('are the same bits as in Slyng', () => {
		expect(PermissionFlags).toEqual(SlyngPermissions);
	});
	it('can be combined and asked about', () => {
		const some = new Permissions('SEND_MESSAGES', 'KICK_MEMBERS');
		expect(some.has('SEND_MESSAGES')).toBe(true);
		expect(some.has('SEND_MESSAGES', 'BAN_MEMBERS')).toBe(false);
		expect(some.any('BAN_MEMBERS', 'KICK_MEMBERS')).toBe(true);
		expect(some.remove('KICK_MEMBERS').toArray()).toEqual(['SEND_MESSAGES']);
		expect(new Permissions('ADMINISTRATOR').has('BAN_MEMBERS')).toBe(true);
		expect(new Permissions(`${some.bits}`).bits).toBe(some.bits);
		expect(() => new Permissions('FLY' as never)).toThrow(/FLY/);
	});
});

it('has types that match the service', () => {
	const script = join(import.meta.dirname, '../scripts/generate-types.mjs');
	execFileSync(process.execPath, [script, '--check']);
});
