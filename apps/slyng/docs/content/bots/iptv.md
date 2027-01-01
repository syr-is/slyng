---
title: IPTV bot
description: Set up the example bot that plays the channels of an M3U list in a voice channel, and see how it is built.
status: available
since: '1.3'
order: 8
---

The [IPTV bot](https://github.com/syr-is/slyng/tree/main/examples/iptv-bot) in the Slyng repository plays the channels of an `.m3u` list in a voice channel. Use it as it is, or as a start for your own.

::: warning
The bot comes without channels. Play only streams that you have the right to show to others, such as your own, or those of a broadcaster that allows it. A subscription for yourself usually doesn't cover showing it to a group, and the rules for sharing a television tuner differ between countries.
:::

## Run it

You need Node.js 22 or newer and [ffmpeg](/bots/voice-and-video#what-you-need).

1. Make a bot under `/developers`, copy its token and add it to your server, as in [your first bot](/bots/quick-start). It has to be able to read the voice channel and join calls there.
2. Get the example and install what it needs. The library comes from the 1.3.0 release on GitHub.

```bash
git clone https://github.com/syr-is/slyng.git
cp -r slyng/examples/iptv-bot iptv-bot
cd iptv-bot
npm install
cp .env.example .env
```

3. Fill in `.env`:

```ini file=.env
SLYNG_TOKEN=paste-the-token-here
SLYNG_URL=https://chat.example.com
PLAYLIST=channels.m3u
```

4. Run `npm start`, and leave it running.

`PLAYLIST` is a file or a web address. A list looks like this:

```text file=channels.m3u
#EXTM3U
#EXTINF:-1 tvg-logo="https://media.example.com/one.png" group-title="Club",Club channel
https://media.example.com/club/live.m3u8
#EXTINF:-1 group-title="Club",Camera at the lake
https://media.example.com/lake/live.m3u8
```

These settings are optional:

| Setting         | What it does                                                                                               |
| --------------- | ---------------------------------------------------------------------------------------------------------- |
| `BITRATE`       | Bits per second for the picture, 2500000 if you leave it out. Lower it if the picture stutters             |
| `ALLOW_LOCAL`   | `1` if the streams in your list are on your own network, such as a tuner. Use it only for a list you trust |
| `ALLOW_ANY_URL` | `1` lets people play any web address with `/play`, instead of only your list                               |

## Use it

| Command              | What happens                                                            |
| -------------------- | ----------------------------------------------------------------------- |
| `/channels [search]` | Shows the list, 25 to a page, with a menu to pick from. Only you see it |
| `/play channel`      | Joins your voice channel and plays. It suggests channels while you type |
| `/pause`             | Pauses, or goes on. A live channel goes on at the present               |
| `/volume percent`    | From 0 to 200                                                           |
| `/stop`              | Stops and leaves                                                        |

The message with the channel's name has buttons for the same things. Only people in the voice channel can use them. The bot leaves half a minute after the last person did.

The bot can play in many voice channels at once, also on different servers. Channels that pick the same thing watch it together through one [broadcast](/bots/voice-and-video#the-same-in-several-calls), and the others get something else. Pausing and stopping are for your own voice channel. The volume can only change while no other channel watches the same thing, because the sound is encoded once for all of them.

What is on is opened and encoded once, however many channels watch it. The upload grows with every voice channel, by about 2.6 Mbit/s with the usual settings.

## How it is built

`parsePlaylist()` reads the list, from a text or from an address:

```typescript
import { readFile } from 'node:fs/promises';
import { parsePlaylist } from '@slyng/bot/voice';

const channels = await parsePlaylist(await readFile('channels.m3u', 'utf8'));
for (const { name, group, url } of channels) console.log(group, name, url);
```

The rest is what the other pages describe. `/play` has an option with [suggestions](/bots/commands#suggestions-while-someone-types), the list is a [menu](/bots/interactions#menus) with buttons to turn the page, and a [broadcast](/bots/voice-and-video#the-same-in-several-calls) for each address plays it in every channel that wants it.

Four details are worth copying into your own bot:

- **Defer before joining.** Joining and opening a stream can take longer than the 3 seconds you have for an answer.
- **Check who presses.** `client.voiceStates` tells which channel someone is in, and only people who hear the stream may change it.
- **Decide what happens without viewers.** The library keeps a broadcast running when no call is left. This bot has no use for that, so it listens to `detached` and stops it.
- **Keep addresses private.** The streams in a list often have a password in their address. The bot shows names, groups and logos, and writes details of errors only to its own log.
