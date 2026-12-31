# IPTV bot

Plays the channels of an `.m3u` list in a [Slyng](https://github.com/syr-is/slyng) voice channel, as a shared screen with sound. Everyone in the call sees the same picture at the same time.

It comes without any channels, and we can't help you find some. Use streams you have the right to show to others: your own, a public broadcaster that allows it, or a TV tuner where the law lets you share it. A subscription for yourself usually doesn't cover that.

## What it does

| Command              | What happens                                                            |
| -------------------- | ----------------------------------------------------------------------- |
| `/channels [search]` | Shows the list, 25 to a page, with a menu to pick from. Only you see it |
| `/play channel`      | Joins your voice channel and plays. Suggests channels while you type    |
| `/pause`             | Pauses, or goes on. Live channels go on at the present                  |
| `/volume percent`    | From 0 to 200                                                           |
| `/stop`              | Stops and leaves                                                        |

The message with the channel's name has buttons for the same things. Only people in the voice channel can use them. The bot leaves half a minute after the last person did.

A bot can be in one call at a time, so on several servers they take turns.

## Run it on your own computer

You need [Node.js](https://nodejs.org) 22 or later and ffmpeg:

- **macOS:** `brew install ffmpeg`
- **Windows:** `winget install ffmpeg`, then open a new terminal
- **Debian, Ubuntu:** `sudo apt install ffmpeg`

Then:

1. Open `/developers` on your Slyng site, create a bot, copy its token and add the bot to your server. It has to be able to see the voice channel, connect, and share video there.
2. Copy this folder, and in it run `npm install`.
3. Copy `.env.example` to `.env` and fill in the token, the address of your site and where your list is.
4. Run `npm start`, and leave it running.

The bot connects out to the server, so you don't have to open any ports.

A picture of 720p takes about 2.6 Mbit/s of your upload, however many people watch: the server passes it on. If it stutters, set a lower `BITRATE`. Making the picture takes about a quarter of one core on a recent laptop.

## What it may open

People in a chat could ask a bot to open anything, so there are limits:

- Only channels from your list are played, unless you set `ALLOW_ANY_URL=1`.
- Files on your computer are never played.
- Addresses on your own network are refused, also when a stream or playlist on the internet points there. `ALLOW_LOCAL=1` allows them for your list. ffmpeg then follows whatever the streams in your list point to, so only set it for a list you trust.

The list itself may contain passwords for the streams. The bot shows names, groups and logos, never addresses.

## Licence

MIT. Take it apart and make your own.
