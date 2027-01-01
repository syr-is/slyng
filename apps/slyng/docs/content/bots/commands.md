---
title: Commands
description: Give a bot commands such as /roll, with options, choices, suggestions while typing, subcommands and permissions.
status: available
since: '1.3'
order: 4
---

When someone types `/` in a channel, Slyng shows the commands of the bots there. You say once which commands your bot has, and get an event each time someone uses one.

When several bots have commands in a channel, people can [choose a bot](/using/messages#use-a-command) by its picture and search only its commands. Under **All**, each command stands next to the name and picture of its bot, and the ones a person uses most come first. Give your bot a name and a picture that people recognize, under **Profile** on its page in `/developers`, and start descriptions with what the command does: on a narrow screen, long ones are cut off.

## A command with an option

```typescript file=index.ts
import { Client, CommandBuilder } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL! });

const roll = new CommandBuilder()
	.setName('roll')
	.setDescription('Roll a die')
	.addIntegerOption((option) =>
		option.setName('sides').setDescription('How many sides').setMinValue(2).setMaxValue(1000)
	);

client.on('ready', async () => {
	await client.commands.set([roll]);
});

client.on('interactionCreate', async (interaction) => {
	if (!interaction.isCommand() || interaction.commandName !== 'roll') return;
	const sides = interaction.options.getInteger('sides') ?? 6;
	await interaction.reply(`You rolled ${1 + Math.floor(Math.random() * sides)}`);
});

client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

`client.commands.set()` replaces the whole list, so give it all your commands at once. An empty list removes them. The bot's page under `/developers` shows what is registered.

Answer within 3 seconds. If your work takes longer, [defer the answer](/bots/interactions#when-an-answer-takes-longer).

## Kinds of options

| Method             | Read it with           | What people can enter |
| ------------------ | ---------------------- | --------------------- |
| `addStringOption`  | `options.getString()`  | Text                  |
| `addIntegerOption` | `options.getInteger()` | Whole numbers         |
| `addNumberOption`  | `options.getNumber()`  | Any numbers           |
| `addBooleanOption` | `options.getBoolean()` | Yes or no             |
| `addUserOption`    | `options.getUser()`    | A person              |
| `addChannelOption` | `options.getChannel()` | A channel             |
| `addRoleOption`    | `options.getRole()`    | A role                |

Options are optional until you call `setRequired()`. The methods that read them give `null` when someone left the option out. Pass `true` as the second argument for a required one, as in `getString('text', true)`, and you never get `null`.

- `setMinValue()` and `setMaxValue()` limit a number.
- `setMinLength()` and `setMaxLength()` limit a text.
- `addChoices()` lets people pick from a fixed list of up to 25.

## Subcommands, choices and permissions

A command can have subcommands, so that related ones stay together. This one is for people who may time out members, and it doesn't appear in direct messages.

```typescript file=index.ts
import { Client, CommandBuilder } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL! });
const MINUTE = 60_000;

const quiet = new CommandBuilder()
	.setName('quiet')
	.setDescription('Give someone a break from writing')
	.setRequiredPermissions('TIMEOUT_MEMBERS')
	.setDirectMessages(false)
	.addSubcommand((sub) =>
		sub
			.setName('start')
			.setDescription('Start a break')
			.addUserOption((o) => o.setName('who').setDescription('Who').setRequired())
			.addIntegerOption((o) =>
				o
					.setName('length')
					.setDescription('How long')
					.setRequired()
					.addChoices({ name: '10 minutes', value: 10 }, { name: '1 hour', value: 60 })
			)
	)
	.addSubcommand((sub) =>
		sub
			.setName('end')
			.setDescription('End a break early')
			.addUserOption((o) => o.setName('who').setDescription('Who').setRequired())
	);

client.on('ready', async () => {
	await client.commands.set([quiet]);
});

client.on('interactionCreate', async (interaction) => {
	if (!interaction.isCommand() || interaction.commandName !== 'quiet') return;
	const who = interaction.options.getUser('who', true);
	const member = await interaction.server?.members.fetch(who.id);
	if (!member) return;
	if (interaction.options.getSubcommand() === 'start') {
		const minutes = interaction.options.getInteger('length', true);
		await member.timeout(minutes * MINUTE, `Asked for by ${interaction.user.name}`);
		await interaction.reply({ content: `A break of ${minutes} minutes`, ephemeral: true });
	} else {
		await member.timeout(null);
		await interaction.reply({ content: 'The break is over', ephemeral: true });
	}
});

client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

A command has either subcommands or other options, and a subcommand can't have subcommands of its own.

`setRequiredPermissions()` is about the person who uses the command. The bot needs the permission as well, because it is the bot that acts. In this example both need Time out members.

## When the bot isn't allowed

Slyng doesn't check beforehand whether the bot can do what a command is for. The command still shows up, and your bot still gets it. When the bot then tries something that its [roles](/using/roles) don't allow, nothing happens on the server and that call throws a `SlyngError` with the code `forbidden`. The message names what is missing, such as `TIMEOUT_MEMBERS required`.

Catch it, and tell the person:

```typescript file=index.ts
import { Client, SlyngError } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL! });

client.on('interactionCreate', async (interaction) => {
	if (!interaction.isCommand() || interaction.commandName !== 'tidy') return;
	await interaction.deferReply({ ephemeral: true });
	try {
		const deleted = await interaction.channel?.purge(10, (m) => m.author.bot);
		await interaction.editReply(`Deleted ${deleted ?? 0} messages`);
	} catch (error) {
		if (!(error instanceof SlyngError) || error.code !== 'forbidden') throw error;
		await interaction.editReply("I'm not allowed to do that here. Ask someone to change my role.");
	}
});

client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

The error has a field `missing` with the name of the permission, such as `MANAGE_MESSAGES`. You can also say what the bot needs for a command, with `setBotPermissions()`:

```ts
import { CommandBuilder } from '@slyng/bot';

const tidy = new CommandBuilder()
	.setName('tidy')
	.setDescription('Delete my last messages')
	.setBotPermissions('MANAGE_MESSAGES');
```

Where the bot lacks one of these, Slyng tells the person which one, and your bot isn't asked. The page that installs the bot also warns which commands won't work when somebody turns a permission off. Direct messages have no roles, so nothing is checked there.

- **If you don't catch it**, the person never learns the reason. They see that the bot didn't respond, after 3 seconds, or after 15 minutes if you deferred. The error arrives in your `error` event.
- **If the bot may not write in the channel**, a normal answer fails as well. A [private answer](/bots/interactions#private-answers) still works, as long as the bot can read the channel. That makes it the safe choice for bad news.
- **Several steps** aren't undone together. What the bot did before the refusal stays done. To find out first, `await channel.fetchMyPermissions()` gives what the bot may do in a channel.

## Suggestions while someone types

For a long or changing list, call `setAutocomplete()` on an option. Your bot is asked for up to 25 suggestions while the person types.

```typescript file=index.ts
import { Client, CommandBuilder } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL! });
const cities = ['Amsterdam', 'Berlin', 'Lisbon', 'London', 'Paris', 'Prague', 'Vienna'];

const time = new CommandBuilder()
	.setName('meet')
	.setDescription('Suggest a city to meet in')
	.addStringOption((option) =>
		option.setName('city').setDescription('Which city').setRequired().setAutocomplete()
	);

client.on('ready', async () => {
	await client.commands.set([time]);
});

client.on('interactionCreate', async (interaction) => {
	if (interaction.isAutocomplete()) {
		const typed = interaction.focused.value.toLowerCase();
		const found = cities.filter((city) => city.toLowerCase().includes(typed));
		await interaction.respond(found.slice(0, 25).map((city) => ({ name: city, value: city })));
		return;
	}
	if (interaction.isCommand() && interaction.commandName === 'meet') {
		await interaction.reply(`How about ${interaction.options.getString('city', true)}?`);
	}
});

client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

Suggestions are only help. People can send something else, so check the value when the command arrives.

## Commands for one server

`server.commands.set()` registers commands for a single server. If one has the same name as a command that works everywhere, the server gets its own version.

```typescript
import { Client, CommandBuilder } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL! });

client.on('ready', async () => {
	const server = client.servers.cache.find((s) => s.name === 'Chess club');
	await server?.commands.set([
		new CommandBuilder().setName('pairings').setDescription('Who plays whom this week')
	]);
});

client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

You can register 100 commands that work everywhere, and 100 more for each server. All sizes are in [limits and errors](/bots/limits#commands).

## When a command doesn't show up

- The bot has to be able to read the channel.
- The person needs to be able to send messages there, and needs the permissions you set.
- In direct messages, a command appears unless you called `setDirectMessages(false)`. Commands of one server never appear there.
- While the bot isn't running, people are told that it is offline.
