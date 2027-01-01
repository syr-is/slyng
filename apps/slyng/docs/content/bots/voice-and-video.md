---
title: Sound and video
description: Make a bot join a call and play music, films or live streams from a web address or a file on the computer it runs on.
status: available
since: '1.3'
order: 7
---

A bot can join voice channels, play sound and share a picture there. Everyone in a call sees and hears the same thing at the same time. The picture appears like a shared screen. A bot can be in [many calls at once](#several-calls).

## What you need

- **Node.js 22.18 or newer**, which runs TypeScript files as they are.
- **ffmpeg** on the computer the bot runs on. The library uses it to open whatever you want to play and turn it into the one format a call can carry. A bot that only joins and listens works without it.
- **Permission** to read the voice channel and to join calls there.
- **Enough upload.** The usual picture needs about 2.6 Mbit/s for each call, however many people watch there, because the call server passes it on.

Install ffmpeg:

| System         | Command                   |
| -------------- | ------------------------- |
| macOS          | `brew install ffmpeg`     |
| Windows        | `winget install ffmpeg`   |
| Debian, Ubuntu | `sudo apt install ffmpeg` |

It has to include the encoder `libvpx`. The packages above do. You can check with `ffmpeg -encoders`.

This page shows TypeScript. Bots in Python can do the same, see [Calls](/bots/python#calls) there.

## Play something from the web

This bot joins the voice channel that you are in.

```typescript file=index.ts
import { Client, CommandBuilder } from '@slyng/bot';
import { Player } from '@slyng/bot/voice';

const client = new Client({ url: process.env.SLYNG_URL! });

client.on('ready', async () => {
	await client.commands.set([
		new CommandBuilder()
			.setName('watch')
			.setDescription('Play a video in your voice channel')
			.setDirectMessages(false)
			.addStringOption((o) => o.setName('address').setDescription('Its web address').setRequired())
	]);
});

client.on('interactionCreate', async (interaction) => {
	if (!interaction.isCommand() || interaction.commandName !== 'watch') return;

	const place = client.voiceStates.get(interaction.userId);
	const channel = place?.channel;
	if (!channel?.isVoice() || place?.serverId !== interaction.serverId) {
		await interaction.reply({ content: 'Join a voice channel first.', ephemeral: true });
		return;
	}
	if (channel.call) {
		await interaction.reply({ content: "I'm already playing there.", ephemeral: true });
		return;
	}

	await interaction.deferReply();
	const call = await channel.join();
	const player = new Player(call);
	player.on('ended', () => call.leave());
	player.on('error', (error) => {
		console.error(error);
		call.leave();
	});

	try {
		await player.play(interaction.options.getString('address', true));
		await interaction.editReply('Enjoy!');
	} catch (error) {
		console.error(error);
		call.leave();
		await interaction.editReply("I couldn't play that.");
	}
});

client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

```bash
node --env-file=.env index.ts
```

`play()` resolves when it starts, and fails with a `PlayerError` if it can't. An error after that arrives as the `error` event. Leave the call when you are done. Until then the bot stays in it, also when nothing plays.

::: note
Play only what you have the right to show to others. An account with a streaming service, or a disc you bought, usually doesn't cover that.
:::

## Play files

Files are off by default, so that nobody in a chat can make your bot open one. Turn them on for paths that you choose yourself, never for something a person typed.

```typescript file=index.ts
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from '@slyng/bot';
import { Player } from '@slyng/bot/voice';

const FOLDER = './music';
const client = new Client({ url: process.env.SLYNG_URL! });

client.on('ready', async () => {
	const channel = client.channels.cache.find((c) => c.isVoice() && c.name === 'Radio');
	if (!channel?.isVoice()) throw new Error('There is no voice channel called Radio');

	const songs = (await readdir(FOLDER)).filter((name) => /\.(mp3|flac|ogg)$/i.test(name));
	if (!songs.length) throw new Error(`There is no music in ${FOLDER}`);

	const player = new Player(await channel.join());
	let next = 0;
	const playNext = () => {
		const song = songs[next++ % songs.length];
		return player.play(join(FOLDER, song), { allowFiles: true, audioOnly: true });
	};
	player.on('ended', () => playNext().catch(console.error));
	player.on('error', console.error);
	player.setVolume(0.5);
	await playNext();
});

client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

For a video, pass its path and leave out `audioOnly`:

```javascript
await player.play('./videos/holiday.mp4', { allowFiles: true });
```

`audioOnly` leaves out the picture, which saves most of the work and the upload.

## Several calls

`join()` leaves the bot's other calls alone. `client.calls` has all of them by the ID of their channel, and `channel.call` is the one in that channel. Joining a channel again replaces the earlier call there. How many calls there can be is under [limits](/bots/limits#calls).

### A player for each call

`call.play()` plays something in this call only, with its own position. That is also so when two calls play the same file.

```typescript
import type { VoiceChannel } from '@slyng/bot';

async function watch(channel: VoiceChannel, address: string) {
	const call = channel.call ?? (await channel.join());
	await call.play(address);
}

/** Skips 30 seconds here, and nowhere else. */
function skip(channel: VoiceChannel) {
	const { call } = channel;
	if (call?.canSeek) call.seek(call.position + 30_000);
}
```

`call.player` is the `Player` behind it. Each player reads and encodes its own picture, which takes about a quarter of a processor core with the usual settings.

### The same in several calls

A `Broadcast` shows one thing in any number of calls, all at the same point. It is read and encoded once. Each call is still encrypted with its own keys and sent separately, so the upload grows with every call.

```typescript
import type { VoiceChannel } from '@slyng/bot';
import { Broadcast } from '@slyng/bot/voice';

async function premiere(channels: VoiceChannel[], address: string) {
	const broadcast = new Broadcast();
	broadcast.on('error', console.error);
	broadcast.on('detached', (call, error) => {
		if (error) console.error(`Channel ${call.channelId} is out:`, error.message);
	});
	for (const channel of channels) broadcast.attach(await channel.join());
	await broadcast.play(address);
	return broadcast;
}
```

Calls can be attached and detached while it plays, and the others don't notice. A call that comes later starts at the current position and shows the picture within about two seconds. A call shows one thing at a time, so attaching it to another broadcast or calling `call.play()` takes it out of the first. If one call ends or has a bad connection, the others go on.

The same bot can have several broadcasts, and calls with a player of their own next to them.

The methods do what they say to the thing you call them on:

- `broadcast.pause()`, `seek()`, `stop()` and `setVolume()` are for all its calls.
- `call.pause()` stops sending to that call, and the others go on. After `call.resume()` it is back with them, where the broadcast is by then.
- `call.stop()` takes the call out of the broadcast. The bot stays in the call.
- `call.seek()` throws a `PlayerError` with the code `shared`, because all calls of a broadcast are at the same point. Seek the broadcast, or give the call its own player. `broadcast.position` says where to start:

```typescript
import type { VoiceConnection } from '@slyng/bot';
import type { Broadcast } from '@slyng/bot/voice';

async function skipOnlyHere(call: VoiceConnection, broadcast: Broadcast, address: string) {
	await call.play(address, { start: broadcast.position + 30_000 });
}

/** Back to the others. */
function rejoin(call: VoiceConnection, broadcast: Broadcast) {
	broadcast.attach(call);
}
```

### Who controls it

That is up to your bot. Slyng has no commands for playing and decides nothing about who may pause or jump. It can show [buttons on the picture](#buttons-on-the-picture) if you ask for them, and tells your bot who pressed one. A broadcast belongs to no call, so you can make and control it from anywhere: a command in another channel or server, a button, a timer or your own website. It also goes on when no call is attached.

One possibility is a master channel. Here, what people write in the text channel `control-room` changes the broadcast for every voice channel that shows it:

```typescript file=index.ts
import { Client } from '@slyng/bot';
import { Broadcast } from '@slyng/bot/voice';

const client = new Client({ url: process.env.SLYNG_URL! });
const broadcast = new Broadcast();

client.on('messageCreate', async (message) => {
	const { channel, author, content } = message;
	if (author.bot || !('name' in channel) || channel.name !== 'control-room') return;
	const [word, value] = content.split(' ');
	try {
		if (word === '!play') await broadcast.play(value);
		if (word === '!pause') broadcast.pause();
		if (word === '!resume') broadcast.resume();
		if (word === '!seek') broadcast.seek(Number(value) * 1000);
	} catch (error) {
		console.error(error);
		await message.reply("That didn't work.");
	}
});

client.on('ready', async () => {
	const screens = client.channels.cache.filter((c) => c.isVoice() && c.name === 'Cinema');
	for (const screen of screens.values()) {
		if (screen.isVoice()) broadcast.attach(await screen.join());
	}
});

broadcast.on('seeked', (ms) => console.log(`Everyone is at ${ms / 1000} seconds`));
broadcast.on('error', console.error);
client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

Only let people into that channel who may decide for everyone. The events below tell a control panel what is going on.

### Without controls

A simple live stream needs none of this. Play it, and that is all:

```typescript
import type { VoiceChannel } from '@slyng/bot';

async function camera(channel: VoiceChannel) {
	const call = await channel.join();
	await call.play('https://media.example.com/lake/live.m3u8', { live: true });
}
```

## Pause, seek and volume

A `Player` and a `Broadcast` have the same methods, properties and events. A call has `play()`, `pause()`, `resume()`, `seek()` and `stop()` too, for what is on in that call.

| Method or property            | What it does                                                      |
| ----------------------------- | ----------------------------------------------------------------- |
| `player.pause()`, `resume()`  | A file goes on where it was. A live stream goes on at the present |
| `player.seek(ms)`             | Jumps to a position in milliseconds                               |
| `player.setVolume(level)`     | From 0 to 2. 1 is as loud as the source                           |
| `player.stop()`               | Stops and takes away the picture. The bot stays in the call       |
| `player.play(other)`          | Plays something else instead                                      |
| `player.position`, `duration` | In milliseconds. `duration` is `null` for live streams            |
| `player.state`                | `idle`, `buffering`, `playing` or `paused`                        |
| `player.source`               | What `play()` was given, or `null`                                |
| `player.isLive`               | Whether it is a live stream                                       |
| `player.canSeek`, `canPause`  | Whether `seek()` and `pause()` work with what is on               |
| `player.isWatched()`          | Whether anyone watches the picture                                |

Seeking works for files and web addresses with a known length. For anything else it throws a `PlayerError` with the code `not_seekable`. Pausing works for everything except live sources that can't be opened again, such as a Node.js stream with `live: true`. Those throw `not_pausable`. While a video is paused, the picture stays there, also for someone who joins. The library sends it again once a second for that.

On a call these are `call.playerState`, `position`, `isLive`, `canSeek` and `canPause`. `call.broadcast` is the broadcast it shows, or `null`.

| Event                            | When                                                                         |
| -------------------------------- | ---------------------------------------------------------------------------- |
| `playing`, `paused`, `buffering` | The state changed                                                            |
| `seeked`, with the position      | `seek()` was called                                                          |
| `sourceChange`, with the source  | Something else was put on, or `null` when nothing is on anymore              |
| `ended`                          | It played to the end                                                         |
| `error`                          | It broke off for good                                                        |
| `attached`, `detached`           | A call gets this now, or doesn't anymore. `detached` may come with an error  |
| `viewers`, `{ call, watching }`  | Someone in this call started to watch the picture, or the last one stopped   |
| `control`                        | Someone pressed one of the [buttons on the picture](#buttons-on-the-picture) |

For a queue, play the next one on `ended`. `sourceChange` also comes when the bot leaves the call or shows a broadcast there, and then `play()` is refused with `left` or `stopped`.

A picture that nobody watches isn't encoded. Nothing else happens by itself then: the film goes on, and your bot can pause or stop it if you want that.

## Live streams

Pass the address of the stream to `play()`, for example an HLS address that ends in `.m3u8`. The player notices that it has no length and stays with the present after a stall. If the source breaks off, the player opens it again, waiting longer each time, and gives up after 8 attempts in a row.

You can also give your own ffmpeg arguments. Here they make a test picture with a tone, which is a good way to try out a bot:

```typescript file=index.ts
import { Client } from '@slyng/bot';
import { Player } from '@slyng/bot/voice';

const client = new Client({ url: process.env.SLYNG_URL! });

client.on('ready', async () => {
	const channel = client.channels.cache.find((c) => c.isVoice() && c.name === 'Test');
	if (!channel?.isVoice()) throw new Error('There is no voice channel called Test');
	const player = new Player(await channel.join());
	player.on('error', console.error);
	await player.play({
		input: [
			...['-re', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30'],
			...['-re', '-f', 'lavfi', '-i', 'sine=frequency=440']
		]
	});
});

client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

To let people pick from a list of channels, see the [IPTV bot](/bots/iptv).

### Going back in a live stream

Each viewer can go back in a live stream, for themselves, without your bot doing anything. Their app keeps the last minutes of what it received. By default that is five minutes, and the viewer can choose up to ten.

`rewind` is the most minutes you allow, and `0` turns it off:

```typescript
import type { VoiceConnection } from '@slyng/bot';

async function match(call: VoiceConnection) {
	await call.play('https://media.example.com/match/live.m3u8', { rewind: 2 });
}
```

It is a request to the viewers' apps, not a protection. Whoever can watch a stream can also record it.

This is for live streams with a picture only. The library finds out by itself whether an address is live. Set `live: true` if you know better, for example for a camera that you read through a Node.js stream.

A film or a playlist is different: everyone watches the same moment together, so nobody can jump in it just for themselves. If people should be able to jump in it, offer that in your bot, with [buttons on the picture](#buttons-on-the-picture), a command or a [dashboard](/bots/dashboards). Your bot decides who may, and calls `seek()`. That moves everyone in the call, or in all calls of a broadcast.

## Buttons on the picture

Viewers can get a bar on the picture, with buttons for pausing, jumping and changing to the next thing. Say which ones you want with `controls`. Without it there are none.

Pressing one does nothing but cause the event `control` in your bot. You decide whether this person may, and then do it:

```typescript
import type { VoiceChannel } from '@slyng/bot';
import { Broadcast } from '@slyng/bot/voice';

async function filmNight(channel: VoiceChannel, films: string[]) {
	const broadcast = new Broadcast();
	broadcast.attach(await channel.join());
	const next = async () => {
		const film = films.shift();
		if (film) await broadcast.play(film, { controls: ['pause', 'seek', 'next'] });
		else await broadcast.stop();
	};

	broadcast.on('control', async ({ did, action, position }) => {
		// Here, whoever is in the voice channel may.
		if (!channel.voiceStates.has(did)) return;
		try {
			if (action === 'pause') broadcast.pause();
			if (action === 'resume') broadcast.resume();
			if (action === 'seek') broadcast.seek(position!);
			if (action === 'next') await next();
		} catch (error) {
			console.error(error);
		}
	});
	broadcast.on('ended', () => void next().catch(console.error));
	broadcast.on('error', console.error);
	await next();
}
```

| In `controls` | What viewers get                                                               | `action`          |
| ------------- | ------------------------------------------------------------------------------ | ----------------- |
| `pause`       | A button to pause and go on                                                    | `pause`, `resume` |
| `seek`        | 10 seconds back, 30 forward, and a slider with the time. `position` says where | `seek`            |
| `next`        | A button for the next one                                                      | `next`            |
| `previous`    | A button for the one before                                                    | `previous`        |

The event also has `call`, which says where it was pressed. In a broadcast, `broadcast.pause()` pauses for everyone and `call.pause()` only there.

- The library leaves out `pause` and `seek` if what is on can't do that. `next` and `previous` are always there if you ask for them.
- The bar shows what your bot does, not what someone pressed. If you ignore a press, the app stops waiting after five seconds.
- The library ignores what you didn't offer, and more than 10 presses by one person in 5 seconds.
- In a live stream that viewers can go back in, the bar for [going back](#going-back-in-a-live-stream) takes this place. With `rewind: 0` they get your buttons instead.
- Older apps don't show the buttons, so keep a command for the same things.

## Size and quality

```javascript
await player.play('https://media.example.com/match.m3u8', {
	width: 1920,
	height: 1080,
	fps: 30,
	bitrate: 5_000_000
});
```

Without options, the picture is at most 1280 by 720 with 30 frames a second and 2.5 Mbit/s. Smaller pictures aren't made bigger. The bitrate can't change while something plays, so pick one that your upload can always carry. Higher settings also need a faster computer, because everything is encoded again.

With only these options, the call gets one VP8 picture and Opus sound in stereo at 128 kbit/s, and everyone gets the same quality. A person who joins sees the picture within two seconds.

### Several versions, sound tracks and subtitles

A bot can offer several versions of the picture, sound tracks and subtitles. Each viewer's app picks the picture that suits it, and viewers can change everything in the menu **Picture and sound**. `probe()` says what is in a file or at an address:

```javascript
import { probe } from '@slyng/bot/voice';

const media = await probe('film.mkv', { allowFiles: true });
await player.play('film.mkv', {
	allowFiles: true,
	video: [
		{ codec: 'h264', height: 1080, bitrate: 5_000_000 },
		{ codec: 'vp9', height: 720, bitrate: 1_800_000 },
		{ codec: 'vp8', height: 360, bitrate: 600_000 }
	],
	audio: media.audio,
	subtitles: [
		...media.subtitles.filter((s) => s.text),
		{ source: 'film.pt.srt', language: 'pt', label: 'Português' }
	]
});
```

- `video` takes up to 8 versions in the formats `h264`, `vp9` and `vp8`. Each is encoded separately, and only while somebody watches it.
- `audio` takes up to 16 tracks. The first is for everybody who hasn't chosen.
- `subtitles` takes up to 32, from inside the file or from `.srt` and `.vtt` files. Subtitles that are pictures, as on DVDs, don't work.
- ffmpeg needs `libx264` for H.264 and `libvpx-vp9` for VP9. The usual packages have both.

`play()` can also fail with `encoder_missing`, `too_many_tracks` or `subtitles_not_text`. The rules below apply to `probe()` and to subtitle files too. How it works is in [Streams](/specs/streams).

## What the player may open

Someone in a chat may have picked the address, so the player is careful:

- Only `http` and `https` addresses on the internet work. `allowFiles: true` adds files.
- Addresses on your own computer and network are refused, also when a web page redirects there or a playlist points there. `allowLocal: true` turns that check off. Use it only for addresses you chose yourself.
- Your own ffmpeg arguments are never checked.

| `PlayerError` code | What happened                                                        |
| ------------------ | -------------------------------------------------------------------- |
| `ffmpeg_missing`   | ffmpeg isn't installed, or isn't where the system looks              |
| `source_refused`   | The rules above don't allow this source                              |
| `source_failed`    | It couldn't be opened, has no picture from `start` on, or broke off  |
| `not_seekable`     | You can't jump in this source                                        |
| `not_pausable`     | This is live and can't be opened again later                         |
| `shared`           | You can't jump in one call of a broadcast                            |
| `stopped`          | Something else was played, or `stop()` was called, before it started |
| `left`             | The bot isn't in the call anymore                                    |

## Use less memory in many calls

`@slyng/bot` does calls in TypeScript. Since 1.4.1 there is a second way, written in Rust, for bots in many calls at once. It leaves your bot's thread free and needs much less memory: in a test with 25 calls, Node took 138 MB instead of 677 MB. It is new, so try your bot with it before you rely on it. In Python, calls always work this way.

It is a package of its own, with one file for each system on the [release](https://github.com/syr-is/slyng/releases), and has to be the same version as `@slyng/bot`:

```bash
npm install https://github.com/syr-is/slyng/releases/download/v1.4.1/slyng-bot-media-1.4.1-linux-x64-gnu.tgz
```

The other names end in `linux-arm64-gnu`, `linux-x64-musl`, `linux-arm64-musl`, `darwin-arm64`, `darwin-x64` and `win32-x64`. `musl` is for Alpine. Then ask for it when you make the client:

```typescript
import { Client } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL!, media: 'native' });
const broadcast = await client.createBroadcast();
```

Everything on this page stays the same, except that you make broadcasts with `client.createBroadcast()`. `new Broadcast()` is for calls in TypeScript, and mixing the two throws a `PlayerError` with the code `other_media`. If the package is missing or doesn't fit, `new Client()` throws a `SlyngError` with the code `native_unavailable`. The bot never goes on with TypeScript without telling you.

## When the connection breaks

The call emits `reconnecting`, gets back in by itself and emits `reconnected`. A file waits meanwhile, and a live stream goes on. Each call does that for itself. `closed` means that it is over, because you left, the bot was removed or may not join anymore, or five minutes of trying didn't help.

## Listening

`call.on('audio')` and `call.on('video')` give you what others send, as Opus packets and VP8 frames that are already decrypted. `createAudioDecoder()` turns the packets into samples. Tell people when your bot listens or records. In many countries you need their consent.

With calls in Rust, and so always in Python, up to 32 MB of sound and pictures wait for your bot while it is busy. Beyond that the oldest are left out. After a gap in someone's picture, go on with the next frame where `keyframe` is true.
