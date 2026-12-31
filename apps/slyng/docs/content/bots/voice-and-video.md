---
title: Sound and video
description: Make a bot join a call and play music, films or live streams from a web address or a file on the computer it runs on.
status: available
since: '1.3'
order: 7
---

A bot can join a voice channel, play sound and share a picture there. Everyone in the call sees and hears the same thing at the same time. The picture appears like a shared screen.

## What you need

- **Node.js 22.18 or newer**, which runs TypeScript files as they are.
- **ffmpeg** on the computer the bot runs on. The library uses it to open whatever you want to play and turn it into the one format a call can carry. A bot that only joins and listens works without it.
- **Permission** to read the voice channel and to join calls there.
- **Enough upload.** The usual picture needs about 2.6 Mbit/s, however many people watch, because the call server passes it on.

Install ffmpeg:

| System         | Command                   |
| -------------- | ------------------------- |
| macOS          | `brew install ffmpeg`     |
| Windows        | `winget install ffmpeg`   |
| Debian, Ubuntu | `sudo apt install ffmpeg` |

It has to include the encoder `libvpx`. The packages above do. You can check with `ffmpeg -encoders`.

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
	if (client.voiceState) {
		await interaction.reply({ content: "I'm already in a call.", ephemeral: true });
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

`play()` resolves when it starts, and fails with a `PlayerError` if it can't. An error after that arrives as the `error` event. Leave the call when you are done, because a bot can be in one call at a time.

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

## Pause, seek and volume

| Method or property            | What it does                                                      |
| ----------------------------- | ----------------------------------------------------------------- |
| `player.pause()`, `resume()`  | A file goes on where it was. A live stream goes on at the present |
| `player.seek(ms)`             | Jumps to a position in milliseconds                               |
| `player.setVolume(level)`     | From 0 to 2. 1 is as loud as the source                           |
| `player.stop()`               | Stops and takes away the picture. The bot stays in the call       |
| `player.play(other)`          | Plays something else instead                                      |
| `player.position`, `duration` | In milliseconds. `duration` is `null` for live streams            |
| `player.state`                | `idle`, `buffering`, `playing` or `paused`                        |

Seeking works for files and web addresses with a known length. For anything else it throws a `PlayerError` with the code `not_seekable`. Someone who joins while a video is paused sees no picture until it goes on.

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

Whatever you play, the call gets one VP8 picture and Opus sound in stereo at 128 kbit/s. VP8 is the only video format the library can send today. Everyone gets the same quality, and someone with a slow connection can't switch to a smaller picture. A person who joins sees the picture within two seconds.

::: planned 1.4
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
- Without these options, `play()` does what it did before.
- ffmpeg needs `libx264` for H.264 and `libvpx-vp9` for VP9. The usual packages have both.

`play()` can also fail with `encoder_missing`, `too_many_tracks` or `subtitles_not_text`. The rules below apply to `probe()` and to subtitle files too. How it works is in [Streams](/specs/streams).
:::

## What the player may open

Someone in a chat may have picked the address, so the player is careful:

- Only `http` and `https` addresses on the internet work. `allowFiles: true` adds files.
- Addresses on your own computer and network are refused, also when a web page redirects there or a playlist points there. `allowLocal: true` turns that check off. Use it only for addresses you chose yourself.
- Your own ffmpeg arguments are never checked.

| `PlayerError` code | What happened                                                        |
| ------------------ | -------------------------------------------------------------------- |
| `ffmpeg_missing`   | ffmpeg isn't installed, or isn't where the system looks              |
| `source_refused`   | The rules above don't allow this source                              |
| `source_failed`    | It couldn't be opened, or broke off for good                         |
| `not_seekable`     | You can't jump in this source                                        |
| `stopped`          | Something else was played, or `stop()` was called, before it started |
| `left`             | The bot isn't in the call anymore                                    |

## When the connection breaks

The call emits `reconnecting`, gets back in by itself and emits `reconnected`. A file waits meanwhile, and a live stream goes on. `closed` means that it is over, because you left, the bot was removed or may not join anymore, or five minutes of trying didn't help.

## Listening

`call.on('audio')` and `call.on('video')` give you what others send, as Opus packets and VP8 frames that are already decrypted. `createAudioDecoder()` turns the packets into samples. Tell people when your bot listens or records. In many countries you need their consent.
