# @slyng/bot

Make bots for [Slyng](https://github.com/syr-is/slyng) in Node: messages, commands, buttons, menus, forms and moderation. If you know discord.js, most of this will look familiar.

Needs Node 20 or later. MIT licensed.

## Quick start

1. Open `/developers` on your Slyng site, create a bot and copy its token. It is shown once.
2. Add the bot to a server from the same page.
3. Install the package and run this:

```sh
npm install https://github.com/syr-is/slyng/releases/latest/download/slyng-bot.tgz
```

```js
import { Client } from '@slyng/bot';

const client = new Client({ url: 'https://app.slyng.gg' });

client.on('ready', () => console.log(`Here as ${client.user.name}`));
client.on('messageCreate', async (message) => {
	if (message.author.bot) return;
	if (message.content === '!ping') await message.reply('Pong!');
});

await client.login(process.env.SLYNG_TOKEN);
```

Keep the token out of your code. Anyone who has it controls the bot. If it leaks, revoke it under `/developers`, which disconnects the bot at once.

To try changes without touching the live bot, make a sandbox there. It has a token of its own. With `new Client({ url, expect: 'sandbox' })` the program refuses to start with the token of the live bot, and `client.environment` says which one it is.

`require('@slyng/bot')` works too. A complete bot is in [examples/ping](https://github.com/syr-is/slyng/tree/main/packages/ts/bot/examples/ping).

## Commands

```js
import { CommandBuilder } from '@slyng/bot';

const roll = new CommandBuilder()
	.setName('roll')
	.setDescription('Roll a die')
	.addIntegerOption((o) => o.setName('sides').setDescription('How many sides').setMinValue(2));

client.on('ready', () => client.commands.set([roll]));

client.on('interactionCreate', async (interaction) => {
	if (!interaction.isCommand() || interaction.commandName !== 'roll') return;
	const sides = interaction.options.getInteger('sides') ?? 6;
	await interaction.reply(`You rolled ${1 + Math.floor(Math.random() * sides)}`);
});
```

`client.commands.set()` replaces the commands that work everywhere, `server.commands.set()` those of one server.

Answer within 3 seconds. If you need longer, call `deferReply()` first and `editReply()` within 15 minutes. Add `ephemeral: true` to a reply and only the person who used the command sees it.

- **Subcommands:** `addSubcommand()`, then `interaction.options.getSubcommand()`.
- **Fixed choices:** `addChoices()` on an option.
- **Suggestions while typing:** `setAutocomplete()` on an option. When `interaction.isAutocomplete()`, look at `interaction.focused` and call `interaction.respond(choices)`.
- **Who may use it:** `setRequiredPermissions('BAN_MEMBERS')`.

## Buttons and menus

```js
import { ButtonBuilder, RowBuilder } from '@slyng/bot';

const message = await channel.send({
	content: 'Are you coming?',
	components: [
		new RowBuilder(
			new ButtonBuilder().setCustomId('yes').setLabel('Yes').setStyle('success'),
			new ButtonBuilder().setCustomId('no').setLabel('No').setStyle('danger')
		)
	]
});

const click = await message.awaitComponent({ time: 60_000 });
if (click) await click.update({ content: `You said ${click.customId}`, components: [] });
```

`awaitComponent()` gives `null` when the time is up. To gather more than one, use a collector:

```js
const collector = message.createComponentCollector({ time: 60_000 });
collector.on('collect', (click) => click.reply({ content: 'Noted', ephemeral: true }));
collector.on('end', (clicks) => console.log(`${clicks.length} answers`));
```

Buttons from before a restart still work: handle `interaction.isButton()` and `interaction.customId` in `interactionCreate`. For a menu, use `SelectBuilder` and read `interaction.values`.

## Forms

A form is an answer to a command or a button. What someone fills in comes back as a new interaction.

```js
import { FormBuilder } from '@slyng/bot';

client.on('interactionCreate', async (interaction) => {
	if (interaction.isCommand() && interaction.commandName === 'feedback') {
		await interaction.showForm(
			new FormBuilder()
				.setCustomId('feedback')
				.setTitle('Feedback')
				.addFields({ customId: 'text', label: 'What could be better?', style: 'paragraph' })
		);
	}
	if (interaction.isForm() && interaction.customId === 'feedback') {
		console.log(interaction.fields.get('text'));
		await interaction.reply({ content: 'Thank you!', ephemeral: true });
	}
});
```

## Messages

```js
await channel.send('Hello');
await channel.send({
	embeds: [new EmbedBuilder().setTitle('Report').setColor('#5865f2')],
	files: ['./report.pdf', { data: buffer, name: 'chart.png' }]
});

await message.reply('Hi');
await message.edit('Changed');
await message.react('👍');
await message.pin();
await message.startThread('More about this');
await message.delete();

await user.send('Hello'); // a direct message

const recent = await channel.messages.fetch({ limit: 50 });
const answer = await channel.awaitMessage({ filter: (m) => m.author.id === user.id, time: 30_000 });
```

A string in `files` is a path on your computer. Never pass on one that someone sent you. A message that is too long is refused, not split.

People you don't share a server with can't be messaged first. A first message lands in someone's message requests until they answer.

## Servers and members

```js
const server = client.servers.cache.get(id);
const member = await server.members.fetch(userId);

await member.timeout(10 * 60_000, 'Spam'); // milliseconds, null ends it
await member.kick('Spam');
await member.ban({ reason: 'Spam', deleteMessageSeconds: 3600 });
await member.roles.add(role);

const mine = await server.fetchMyPermissions();
if (mine.has('MANAGE_CHANNELS')) await server.channels.create({ name: 'news' });
```

The caches hold what the bot has seen: every server and channel from the start, members and messages as they come by, roles once you call `server.roles.fetch()`.

## Calls

Joining a call needs Node 22 or later. Calls are end-to-end encrypted, and a bot in one hears and sees it like anyone else there.

```js
import { Player } from '@slyng/bot/voice';

const call = await voiceChannel.join();
const player = new Player(call);
player.on('error', (error) => console.error(error.message));
player.on('ended', () => call.leave());

await player.play('https://example.com/film.mp4');
player.pause();
player.resume();
player.setVolume(0.5);
player.seek(60_000); // milliseconds
```

**Several calls.** A bot can be in many calls at once. `client.calls` lists them, and each has a player of its own. `call.play()`, `pause()`, `seek()` and `stop()` are for that call only. To show the same thing in several calls, attach them to a `Broadcast`. It is read and encoded once, and what you do with it happens in all its calls:

```js
import { Broadcast } from '@slyng/bot/voice';

const broadcast = new Broadcast();
broadcast.attach(await lounge.join());
broadcast.attach(await cinema.join());
await broadcast.play('https://example.com/film.mp4');

// This one goes its own way.
const call = await workshop.join();
await call.play('https://example.com/other.mp4');
```

Each call is sent separately, so the upload grows with every one. [The documentation](https://docs.slyng.gg/bots/voice-and-video#several-calls) has more.

Playing needs [ffmpeg](https://ffmpeg.org) on the computer the bot runs on: `brew install ffmpeg`, `winget install ffmpeg` or `sudo apt install ffmpeg`.

`play()` takes a web address, including `.m3u8` streams, a file, a Node stream, or your own ffmpeg arguments as `{ input: ['-f', 'lavfi', '-i', 'testsrc2'] }`. It shares the picture like a screen, at 1280 by 720, 30 frames a second and 2.5 Mbit/s unless you pass `width`, `height`, `fps` or `bitrate`. ffmpeg can't lower the bitrate while playing, so pick one your upload can carry. `audioOnly: true` leaves out the picture. Someone who joins sees it within two seconds, but while it is paused they see nothing until it goes on.

**What it may open.** Someone in a chat may have picked the address, so by default only http and https addresses on the internet work.

- `allowFiles: true` allows files.
- `allowLocal: true` allows addresses on this computer and its network.

ffmpeg follows redirects and the addresses inside playlists by itself. Without `allowLocal`, all of that goes through a small proxy in the bot that checks each address again, and the certificates of https servers. With it nothing is checked, so don't combine it with addresses from others. Your own ffmpeg arguments are never checked.

**Lists of channels.** `parsePlaylist(textOrAddress)` reads `.m3u` files into `{ name, group, logo, url, id }`. A single stream is also called `.m3u8`; `isHls(text)` tells them apart. It refuses local addresses in the same way, and takes `{ allowLocal: true }` for a list you picked yourself. The [IPTV bot](https://github.com/syr-is/slyng/tree/main/examples/iptv-bot) is built on this.

**When the connection breaks**, the call emits `reconnecting`, gets back in by itself and emits `reconnected`. A file waits meanwhile, a live stream goes on. `closed` means it is over: you left, the bot was removed or may not join anymore, or five minutes of trying didn't help.

**Versions, sound tracks and subtitles.** `play()` also takes `video`, a list of formats (`h264`, `vp9`, `vp8`), sizes and bitrates that viewers' apps pick from, `audio`, a list of sound tracks, and `subtitles`, from inside the file or from `.srt` and `.vtt` files. `probe(source, options)` tells what a source has. Only versions that somebody watches are encoded.

**In Rust.** For bots in many calls, [@slyng/bot-media](https://github.com/syr-is/slyng/tree/main/packages/ts/bot-media) does the same with much less memory. Install it too and give the client `media: 'native'`. Then make broadcasts with `await client.createBroadcast()`.

**Listening.** `call.on('audio')` and `call.on('video')` give you what others send, as Opus packets and VP8 frames. `createAudioDecoder()` turns the packets into samples.

## Act for people

Give the client a `key` from `newBotKey()` or from `/developers`, and it can ask people to let it do things in their name.

```js
const request = await client.requestGrant({
	person: user,
	abilities: [{ id: 'messages.send', why: 'To post your scores', required: true }]
});
await user.send({ content: 'Shall I?', components: [new RowBuilder(request.button())] });

const { grant } = await request.answer(); // throws a GrantError if they refuse
await client.as(grant).channels.send(channel, 'I won 3 to 1');
```

Everything done with `client.as()` is signed by itself. `grant` can be stored as JSON. It has a private key in it, so keep it as safe as the token. More is under [Act for people](https://docs.slyng.gg/bots/acting-for-people).

## Events

| About                    | Events                                                                                                                                                                                                                                                |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Connection               | `ready`, `reconnecting`, `resumed`, `error`                                                                                                                                                                                                           |
| Messages                 | `messageCreate`, `messageUpdate`, `messageDelete`, `messageReactionAdd`, `messageReactionRemove`, `messagePin`, `messageUnpin`, `pollUpdate`, `typingStart`, `threadUpdate`                                                                           |
| Commands, buttons, forms | `interactionCreate`                                                                                                                                                                                                                                   |
| People                   | `memberJoin`, `memberUpdate`, `memberLeave`, `presenceUpdate`, `userUpdate`, `voiceStateUpdate`                                                                                                                                                       |
| Servers                  | `serverCreate`, `serverUpdate`, `serverDelete`, `channelCreate`, `channelUpdate`, `channelDelete`, `categoryCreate`, `categoryUpdate`, `categoryDelete`, `roleCreate`, `roleUpdate`, `roleDelete`, `invitesUpdate`, `emojisUpdate`, `overridesUpdate` |

Events ending in `Update` that carry something give you `(before, after)`. `before` is `null` when the bot hadn't seen it yet.

## Connection and errors

The client reconnects by itself and picks up where it left off. `resumed` has `missed: true` when it was away too long and some events are lost. Rate limits are waited out.

A message is not sent twice: if the connection breaks while sending, you get an error with the code `unavailable` or `timeout`, and it may or may not have arrived.

Everything that fails throws a `SlyngError` with a `code`, such as `forbidden`, `not_found`, `invalid` or `rate_limited`:

```js
try {
	await member.kick();
} catch (error) {
	if (error.code === 'forbidden') await message.reply("I'm not allowed to do that");
	else throw error;
}
```

Listen for `error` too. It tells you when the token was revoked and the bot is gone for good, and when one of your own async listeners failed. Without a listener, the process ends.

To develop against a Slyng on your own computer, use `url: 'http://localhost:5179'`. Plain `http://` to anywhere else is refused, because the token could be read on the way. `allowInsecure: true` turns that off.
