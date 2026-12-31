import { status } from '@grpc/grpc-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ButtonBuilder, FormBuilder, RowBuilder, type AnyInteraction } from '../src/index';
import type { Request } from '../src/rpc';
import type * as wire from '../src/wire';
import { ANN, cleanUp, connected, ME, message, next, Refusal, until } from './fake-server';

afterEach(cleanUp);

let count = 0;
const base = () => ({
	id: `interaction:${++count}`,
	channelId: 'channel:general',
	serverId: 'server:1',
	userId: ANN,
	createdAt: new Date().toISOString(),
	permissions: '4'
});
const button = (customId: string) => ({ components: [{ type: 'button', customId, label: 'x' }] });

async function used(data: Request<wire.Interaction>) {
	const { fake, client } = await connected();
	fake.on.RespondToInteraction = ({ message: m, update }) => {
		const body = m?.body ?? update?.body;
		return body ? { message: message({ ...body, senderId: ME, ephemeral: m?.ephemeral }) } : {};
	};
	const arrived = next(client, 'interactionCreate');
	fake.send({ interactionCreate: { ...base(), ...data } });
	const [interaction] = await arrived;
	return { fake, client, interaction };
}
const command = (more: Request<wire.Interaction> = {}) =>
	used({ type: 'command', commandId: 'command:1', commandName: 'play', ...more });
function as<K extends 'isCommand' | 'isComponent' | 'isForm' | 'isAutocomplete'>(
	interaction: AnyInteraction,
	check: K
) {
	if (!interaction[check]()) throw new Error(`Not ${check}`);
	return interaction as unknown as K extends 'isCommand'
		? import('../src/index').CommandInteraction
		: K extends 'isComponent'
			? import('../src/index').ComponentInteraction
			: K extends 'isForm'
				? import('../src/index').FormInteraction
				: import('../src/index').AutocompleteInteraction;
}

describe('commands', () => {
	it('bring their options, typed', async () => {
		const { interaction, client } = await command({
			subcommand: 'song',
			options: [
				{ name: 'title', value: { text: 'Hey' } },
				{ name: 'volume', value: { number: 0 } },
				{ name: 'loop', value: { boolean: false } },
				{ name: 'who', value: { text: ANN } },
				{ name: 'where', value: { text: 'channel:talk' } },
				{ name: 'role', value: { text: 'role:1' } }
			]
		});
		const { options, ...play } = as(interaction, 'isCommand');
		expect(play.commandName).toBe('play');
		expect(options.getSubcommand()).toBe('song');
		expect(options.getString('title', true)).toBe('Hey');
		expect(options.getInteger('volume')).toBe(0);
		expect(options.getBoolean('loop')).toBe(false);
		expect(options.getUser('who')?.id).toBe(ANN);
		expect(options.getChannel('where')).toBe(client.channels.cache.get('channel:talk'));
		expect(options.getRole('role')).toMatchObject({ id: 'role:1', partial: true });
		expect(options.getNumber('nothing')).toBeNull();
		expect(() => options.getString('nothing', true)).toThrow(/missing/);
		expect(() => options.getString('volume')).toThrow(/not a string/);
		expect(interaction.permissions.has('MANAGE_MESSAGES')).toBe(true);
	});

	it('are answered once, then followed up', async () => {
		const { fake, interaction } = await command();
		const play = as(interaction, 'isCommand');
		await expect(play.followUp('x')).rejects.toMatchObject({ code: 'not_answered' });
		const reply = await play.reply({ content: 'secret', ephemeral: true });
		expect(fake.asked('RespondToInteraction')[0]).toMatchObject({
			interactionId: play.id,
			message: { body: { content: 'secret' }, ephemeral: true }
		});
		await expect(play.reply('again')).rejects.toMatchObject({ code: 'already_answered' });

		fake.on.SendFollowUp = (r) => message({ ...r.message?.body, senderId: ME });
		expect((await play.followUp('more')).content).toBe('more');

		// Nobody else knows this message, so it has to go through the interaction.
		fake.on.EditInteractionMessage = (r) =>
			message({ ...r.body, id: r.messageId, senderId: ME, ephemeral: true });
		await reply!.edit('changed');
		expect(fake.asked('EditInteractionMessage')[0]).toMatchObject({
			interactionId: play.id,
			messageId: reply!.id
		});
		expect(reply!.channel.messages.cache.has(reply!.id)).toBe(false);
		fake.on.DeleteInteractionMessage = () => ({});
		await play.deleteReply();
		expect(fake.asked('DeleteInteractionMessage')[0]!.messageId).toBeUndefined();
	});

	it('can be deferred', async () => {
		const { fake, interaction } = await command();
		const play = as(interaction, 'isCommand');
		await play.deferReply({ ephemeral: true });
		expect([play.deferred, play.replied]).toEqual([true, false]);
		expect(fake.asked('RespondToInteraction')[0]).toMatchObject({ defer: { ephemeral: true } });
		fake.on.EditInteractionMessage = (r) => message({ ...r.body, senderId: ME });
		expect((await play.editReply('done')).content).toBe('done');
	});

	it('can be answered again when the first try was refused', async () => {
		const { fake, interaction } = await command();
		const play = as(interaction, 'isCommand');
		const answer = fake.on.RespondToInteraction!;
		fake.on.RespondToInteraction = () => {
			throw new Refusal(status.INVALID_ARGUMENT, 'Too long');
		};
		await expect(play.reply('x')).rejects.toThrow('Too long');
		fake.on.RespondToInteraction = answer;
		expect((await play.reply('short'))?.content).toBe('short');
	});

	it('can open a form, and get it back', async () => {
		const { fake, client, interaction } = await command();
		const form = new FormBuilder({ customId: 'report', title: 'Report' }).addFields({
			customId: 'why_me',
			label: 'Why?'
		});
		await as(interaction, 'isCommand').showForm(form);
		expect(fake.asked('RespondToInteraction')[0]!.form).toMatchObject({
			customId: 'report',
			fields: [{ customId: 'why_me', style: 'short', required: true }]
		});
		const arrived = next(client, 'interactionCreate');
		const fields = { why_me: 'Because' };
		fake.send({ interactionCreate: { ...base(), type: 'form', customId: 'report', fields } });
		expect(as((await arrived)[0], 'isForm').fields.get('why_me')).toBe('Because');
	});

	it('are registered for one server or everywhere', async () => {
		const { fake, client } = await connected();
		fake.on.SetCommands = (r) => ({ items: r.commands.map((c) => ({ ...c, id: 'command:1' })) });
		const ping = { name: 'ping', description: 'Pong' };
		await client.commands.set([ping]);
		const [made] = await client.servers.cache.get('server:1')!.commands.set([ping]);
		expect(made).toMatchObject({ id: 'command:1', name: 'ping', directMessages: true });
		expect(fake.asked('SetCommands').map((r) => r.serverId)).toEqual([undefined, 'server:1']);
	});
});

it('autocomplete gets suggestions', async () => {
	const { fake, interaction } = await command({
		type: 'autocomplete',
		focused: 'title',
		options: [{ name: 'title', value: { text: 'He' } }]
	});
	const typing = as(interaction, 'isAutocomplete');
	expect(typing.isRepliable()).toBe(false);
	expect(typing.focused).toEqual({ name: 'title', value: 'He' });
	await typing.respond([{ name: 'Hey', value: 'hey' }]);
	expect(fake.asked('RespondToInteraction')[0]!.choices).toMatchObject({
		items: [{ name: 'Hey', value: { text: 'hey' } }]
	});
});

describe('buttons and menus', () => {
	it('know which of the two they are', async () => {
		const select = { type: 'select', customId: 'pick', options: [{ label: 'a', value: 'a' }] };
		const rows = [button('stop'), { components: [select] }];
		const { interaction } = await used({
			type: 'component',
			customId: 'pick',
			values: [],
			message: message({ senderId: ME, components: rows })
		});
		expect([interaction.isSelect(), interaction.isButton()]).toEqual([true, false]);
	});
	it('change their own message', async () => {
		const { fake, interaction } = await used({
			type: 'component',
			customId: 'stop',
			message: message({ senderId: ME, components: [button('stop')] })
		});
		expect(interaction.isButton()).toBe(true);
		await as(interaction, 'isComponent').update({ content: 'Stopped', components: [] });
		expect(fake.asked('RespondToInteraction')[0]!.update!.body).toMatchObject({
			content: 'Stopped',
			clearComponents: true
		});
	});
});

describe('collectors', () => {
	async function sent() {
		const { fake, client } = await connected();
		fake.on.SendMessage = ({ body }) => message({ ...body, id: 'message:menu', senderId: ME });
		const general = client.channels.cache.get('channel:general')!;
		const menu = await general.send({
			content: 'Pick',
			components: [new RowBuilder(new ButtonBuilder({ customId: 'a', label: 'A' }))]
		});
		const click = (customId: string, id = 'message:menu') =>
			fake.send({
				interactionCreate: {
					...base(),
					type: 'component',
					customId,
					message: message({ id, senderId: ME, components: [button(customId)] })
				}
			});
		return { fake, client, general, menu, click };
	}

	it('gather the clicks on one message until they have enough', async () => {
		const { menu, click } = await sent();
		const collector = menu.createComponentCollector({ filter: (i) => i.customId !== 'b', max: 2 });
		const ended = vi.fn();
		collector.on('end', ended);
		click('a', 'message:other');
		for (const id of ['a', 'b', 'c', 'd']) click(id);
		await until(() => ended.mock.calls.length);
		expect(ended.mock.calls[0]![1]).toBe('max');
		expect(collector.collected.map((i) => i.customId)).toEqual(['a', 'c']);
	});
	it('hand a failed async listener to the client', async () => {
		const { client, menu, click } = await sent();
		const failed = vi.fn();
		client.on('error', failed);
		menu.createComponentCollector().on('collect', async () => {
			throw new Error('too late');
		});
		click('a');
		await until(() => failed.mock.calls.length);
		expect(failed.mock.calls[0]![0].message).toBe('too late');
	});
	it('stop when the time is up, nothing comes, the message goes, or the client does', async () => {
		const { fake, client, general, menu } = await sent();
		const reasons: string[] = [];
		const listen = (c: { on(e: 'end', f: (all: never[], why: string) => void): unknown }) =>
			c.on('end', (_, why) => reasons.push(why));
		listen(general.createMessageCollector({ time: 20 }));
		await until(() => reasons.length === 1);
		listen(general.createMessageCollector({ idle: 20 }));
		await until(() => reasons.length === 2);
		listen(menu.createComponentCollector());
		fake.send({ messageDelete: { channelId: general.id, messageId: menu.id } });
		await until(() => reasons.length === 3);
		listen(general.createMessageCollector());
		client.destroy();
		expect(reasons).toEqual(['time', 'idle', 'deleted', 'destroyed']);
		expect(client.listenerCount('messageCreate')).toBe(0);
	});
	it('await one message or click, or give null', async () => {
		const { fake, general, menu, click } = await sent();
		const answer = general.awaitMessage({ filter: (m) => m.author.id === ANN, time: 2000 });
		fake.send({ messageCreate: message({ senderId: ME, content: 'mine' }) });
		fake.send({ messageCreate: message({ content: 'yes' }) });
		expect((await answer)?.content).toBe('yes');
		const pressed = menu.awaitComponent({ time: 2000 });
		click('a');
		expect((await pressed)?.customId).toBe('a');
		expect(await general.awaitMessage({ time: 10 })).toBeNull();
	});
});
