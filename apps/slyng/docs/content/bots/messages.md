---
title: Messages
description: Send, edit and read messages as a bot, with embeds, files, reactions, polls, threads and direct messages.
status: available
since: '1.3'
order: 6
---

This page shows what a bot can do with messages. For answers to commands and buttons, the same message options work in `interaction.reply()`.

## Text, embeds and files

An embed is a card with a title, text, fields and pictures. Only bots can send them.

```typescript file=index.ts
import { Client, EmbedBuilder } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL! });

client.on('messageCreate', async (message) => {
	if (message.author.bot || message.content !== '!report') return;

	const embed = new EmbedBuilder()
		.setTitle('Weekly report')
		.setDescription('**Three** new members, and one very long discussion.')
		.setColor('#5865f2')
		.addFields(
			{ name: 'Messages', value: '1,204', inline: true },
			{ name: 'Calls', value: '18', inline: true }
		)
		.setFooter('Made this morning')
		.setTimestamp();

	await message.reply({
		content: 'Here it is',
		embeds: [embed],
		files: ['./report.pdf', { data: Buffer.from('name,messages\nAda,310\n'), name: 'members.csv' }]
	});
});

client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

A text in `files` is a path on the computer your bot runs on. You can also give bytes, a stream, or an object with `data` and `name`.

::: warning
Never use a path that someone sent to your bot. They could make it send any file it can read, such as the one with its token.
:::

A message can have 4,000 characters, 10 files and 10 embeds. Longer texts are refused, so split them yourself. The biggest file allowed depends on the site, 100 MB unless its host changed that.

## Edit, delete, react and pin

```typescript file=index.ts
import { Client } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL! });

client.on('messageCreate', async (message) => {
	if (message.author.bot || message.content !== '!count') return;
	const counter = await message.channel.send('3');
	for (const text of ['2', '1', 'Go!']) {
		await new Promise((resolve) => setTimeout(resolve, 1000));
		await counter.edit(text);
	}
	await counter.react('👍');
});

client.on('messageReactionAdd', async (reaction, user) => {
	if (user.id === client.user?.id || reaction.value !== '👍') return;
	const message = await reaction.channel.messages.fetch(reaction.messageId);
	await message.pin();
});

client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

`edit()` changes only the parts you give it. To take away the embeds or buttons, give an empty list. To react with one of the server's own emoji, get it from `server.emojis.fetch()` and pass it to `react()`.

Deleting or pinning someone else's message needs the permission Manage messages.

## Polls

```typescript file=index.ts
import { Client, CommandBuilder } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL! });

client.on('ready', async () => {
	await client.commands.set([
		new CommandBuilder().setName('film-night').setDescription('Vote on a film for Friday')
	]);
});

client.on('interactionCreate', async (interaction) => {
	if (!interaction.isCommand() || interaction.commandName !== 'film-night') return;
	await interaction.channel.createPoll({
		question: 'What do we watch on Friday?',
		options: ['Metropolis', 'Nosferatu', 'The General'],
		multiple: true,
		hours: 48
	});
	await interaction.reply({ content: 'The poll is up', ephemeral: true });
});

client.on('pollUpdate', ({ results }) => {
	if (results) console.log(`${results.voters} people have voted`);
});

client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

A poll has 2 to 10 options and runs from one hour to 28 days. It can't be edited. `message.endPoll()` ends it early, and `message.fetchVoters()` tells who picked an option, unless you made the poll with `anonymous: true`. The bot needs the permission Create polls.

## Older messages and waiting for an answer

The library keeps the messages that arrive while the bot runs, 200 for each channel. Ask the server for older ones. `awaitMessage()` waits for the next message that fits.

```typescript file=index.ts
import { Client } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL! });

client.on('messageCreate', async (message) => {
	if (message.author.bot || message.content !== '!quiz') return;
	const { channel } = message;

	const recent = await channel.messages.fetch({ limit: 100 });
	const asked = recent.filter((m) => m.content.startsWith('Quiz:')).size;

	await channel.send(`Quiz: what is ${asked + 2} times 3?`);
	const answer = await channel.awaitMessage({
		filter: (m) => m.authorId === message.authorId,
		time: 20_000
	});
	if (!answer) await channel.send('Time is up.');
	else if (answer.content === String((asked + 2) * 3)) await answer.reply('Correct!');
	else await answer.reply('Not quite.');
});

client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

One request gives up to 100 messages. For more, pass the oldest one you have as `before`. `server.searchMessages()` searches a server.

::: planned 1.4
Searches get [more filters, an order and pages](/reference/bot-library#searching-messages).
:::

## Threads

```typescript file=index.ts
import { Client } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL! });

client.on('messageCreate', async (message) => {
	if (message.author.bot || !message.content.startsWith('!ask ')) return;
	const question = message.content.slice('!ask '.length).trim();
	if (!question) return;
	const thread = await message.startThread(question.slice(0, 100));
	await thread.send('Answers go here, please.');
});

client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

A thread is a channel like any other for your bot. It is archived after 7 days without a message, or when you call `thread.setArchived()`.

## Direct messages

`user.send()` writes to someone directly. The bot has to share a server with them to write first, and the first message waits in their message requests. When they answer the bot or use one of its commands there, they accept the conversation.

```typescript file=index.ts
import { Client, SlyngError } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL! });

client.on('memberJoin', async (member) => {
	try {
		await member.user.send(`Welcome to ${member.server?.name ?? 'the server'}!`);
	} catch (error) {
		// They may have closed their direct messages.
		if (error instanceof SlyngError && error.code === 'forbidden') return;
		throw error;
	}
});

client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

A bot can write to 60 new people in an hour. Conversations with bots aren't end-to-end encrypted.

## Mentions

Put a user in your text to mention them: `${user}` becomes `<@` and their DID and `>`, which the apps show as a name. `message.isMentioned(client.user!)` tells whether a message mentions your bot. `@everyone` notifies people only if the bot has the permission Mention everyone.
