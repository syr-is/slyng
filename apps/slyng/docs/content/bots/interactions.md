---
title: Buttons, menus and forms
description: Add buttons, select menus and forms to a bot's messages, and answer them in time, privately or later.
status: available
since: '1.3'
order: 4
---

Using a command, pressing a button, picking from a menu and sending a form are all called interactions. Each one arrives as `interactionCreate`, and your bot answers it.

## Buttons

Put buttons in rows. Each button has a custom ID that you choose, and you get it back when someone presses it.

```typescript file=index.ts
import { ButtonBuilder, Client, CommandBuilder, RowBuilder } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL! });

client.on('ready', async () => {
	await client.commands.set([
		new CommandBuilder().setName('tea').setDescription('Ask who wants tea')
	]);
});

client.on('interactionCreate', async (interaction) => {
	if (interaction.isCommand() && interaction.commandName === 'tea') {
		await interaction.reply({
			content: 'Would you like some tea?',
			components: [
				new RowBuilder(
					new ButtonBuilder().setCustomId('tea:yes').setLabel('Yes, please').setStyle('success'),
					new ButtonBuilder().setCustomId('tea:no').setLabel('No, thanks').setStyle('secondary'),
					new ButtonBuilder().setLabel('About tea').setUrl('https://en.wikipedia.org/wiki/Tea')
				)
			]
		});
	}
	if (interaction.isButton() && interaction.customId.startsWith('tea:')) {
		const wants = interaction.customId === 'tea:yes';
		await interaction.reply({ content: wants ? 'Coming up!' : 'Maybe later', ephemeral: true });
	}
});

client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

The styles are `primary`, `secondary`, `success` and `danger`. A button with an address is a link. It opens the page and sends nothing to your bot.

Buttons on old messages go on working after your bot restarts, as long as you handle them in `interactionCreate` like here. You can put a little data in the custom ID, up to 100 characters. People can't change it, but don't put secrets in it.

## Menus

A menu lets people pick one or more of up to 25 entries. It takes a row of its own. This one replaces the message with the choice:

```typescript file=index.ts
import { Client, CommandBuilder, RowBuilder, SelectBuilder } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL! });

client.on('ready', async () => {
	await client.commands.set([
		new CommandBuilder().setName('pizza').setDescription('Put together a pizza')
	]);
});

client.on('interactionCreate', async (interaction) => {
	if (interaction.isCommand() && interaction.commandName === 'pizza') {
		const menu = new SelectBuilder()
			.setCustomId('toppings')
			.setPlaceholder('Pick up to three toppings')
			.setMinValues(1)
			.setMaxValues(3)
			.addOptions(
				{ label: 'Mushrooms', value: 'mushrooms' },
				{ label: 'Olives', value: 'olives', description: 'Black ones' },
				{ label: 'Peppers', value: 'peppers' },
				{ label: 'Onions', value: 'onions' }
			);
		await interaction.reply({ content: 'Your pizza', components: [new RowBuilder(menu)] });
	}
	if (interaction.isSelect() && interaction.customId === 'toppings') {
		await interaction.update({
			content: `Pizza with ${interaction.values.join(', ')}`,
			components: []
		});
	}
});

client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

`update()` changes the message that has the button or menu. `reply()` writes a new one.

## Forms

A form opens in a window and has up to five text fields. It is always the answer to a command or a button, so people never see one they didn't ask for. What they fill in arrives as a new interaction.

```typescript file=index.ts
import { Client, CommandBuilder, FormBuilder } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL! });

client.on('ready', async () => {
	await client.commands.set([
		new CommandBuilder().setName('feedback').setDescription('Tell us what you think')
	]);
});

client.on('interactionCreate', async (interaction) => {
	if (interaction.isCommand() && interaction.commandName === 'feedback') {
		await interaction.showForm(
			new FormBuilder().setCustomId('feedback').setTitle('Feedback').addFields(
				{ customId: 'subject', label: 'What is it about?', maxLength: 100 },
				{
					customId: 'text',
					label: 'What could be better?',
					style: 'paragraph',
					required: false
				}
			)
		);
	}
	if (interaction.isForm() && interaction.customId === 'feedback') {
		console.log(interaction.fields.get('subject'), interaction.fields.get('text'));
		await interaction.reply({ content: 'Thank you!', ephemeral: true });
	}
});

client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

Fields are required unless you say otherwise. A form can't be answered with another form.

## Private answers

With `ephemeral: true`, only the person who used the command or button sees the answer. Such a message never becomes part of the channel's history, and its buttons stop working after 15 minutes. Only answers can be private, so your bot can't send a private message in a channel on its own.

## When an answer takes longer

You have 3 seconds for the first answer. If you need more, defer it. The person sees that your bot is working, and you have 15 minutes to fill in the answer.

```typescript file=index.ts
import { Client, CommandBuilder } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL! });

client.on('ready', async () => {
	await client.commands.set([
		new CommandBuilder().setName('report').setDescription('Make the weekly report')
	]);
});

async function makeReport(): Promise<string> {
	await new Promise((resolve) => setTimeout(resolve, 10_000));
	return 'Everything went well this week.';
}

client.on('interactionCreate', async (interaction) => {
	if (!interaction.isCommand() || interaction.commandName !== 'report') return;
	await interaction.deferReply({ ephemeral: true });
	try {
		await interaction.editReply(await makeReport());
		await interaction.followUp({ content: 'The next one is due on Monday.', ephemeral: true });
	} catch (error) {
		console.error(error);
		await interaction.editReply("That didn't work. Try again later.");
	}
});

client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

| Method          | What it does                                                       |
| --------------- | ------------------------------------------------------------------ |
| `reply()`       | Answers with a message                                             |
| `deferReply()`  | Says that an answer is coming. Fill it in with `editReply()`       |
| `update()`      | Changes the message that the button or menu is on                  |
| `deferUpdate()` | Accepts a press without showing anything. Change the message later |
| `showForm()`    | Opens a form                                                       |
| `editReply()`   | Changes the answer you gave                                        |
| `followUp()`    | Adds another message                                               |
| `deleteReply()` | Deletes the answer, or one of the messages you added               |

The first five are first answers, and an interaction gets one of them. A second one fails with the code `already_answered`. The other three come after it, and fail with `not_answered` when they come too early.

Files are uploaded before the answer is sent. For anything big, defer first.

## Waiting for a press

Sometimes the next step belongs right after the question. `awaitComponent()` waits for one press and gives `null` when the time is up.

```typescript file=index.ts
import { ButtonBuilder, Client, RowBuilder } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL! });

client.on('messageCreate', async (message) => {
	if (message.author.bot || message.content !== '!clean') return;
	const question = await message.reply({
		content: 'Delete the last 20 messages here?',
		components: [
			new RowBuilder(
				new ButtonBuilder().setCustomId('yes').setLabel('Delete').setStyle('danger'),
				new ButtonBuilder().setCustomId('no').setLabel('Keep').setStyle('secondary')
			)
		]
	});
	const press = await question.awaitComponent({
		filter: (p) => p.userId === message.authorId,
		time: 30_000
	});
	if (press?.customId !== 'yes' || !press.permissions.has('MANAGE_MESSAGES')) {
		await question.edit({ content: 'Nothing was deleted.', components: [] });
		return;
	}
	await press.deferUpdate();
	await message.channel.purge(20);
});

client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

`interaction.permissions` has what the person may do in that channel. Check it before your bot does something for them that they couldn't do themselves.

To gather several presses, use `message.createComponentCollector()`. It emits `collect` for each one and `end` when it is over. Both ways of waiting are lost when your bot restarts, so handle anything that should last in `interactionCreate`.
