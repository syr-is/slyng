---
title: Limits and errors
description: How many requests, messages, commands, buttons and files a bot can use, and which error codes tell you what went wrong.
status: available
since: '1.3'
order: 10
---

These are the limits in Slyng 1.3. Most of them come back as an error with an explanation when you go over them.

## How often

| What                                | Limit                                                    |
| ----------------------------------- | -------------------------------------------------------- |
| Requests of one bot                 | 30 a second, and up to 60 at once after a quiet moment   |
| Requests under way at the same time | 30                                                       |
| Connections of one bot              | 5 at a time                                              |
| New connections                     | One every 5 seconds, and up to 10 in a row after a pause |
| Direct messages to new people       | 60 people an hour                                        |
| Commands and presses by one person  | 2 a second, and up to 10 at once                         |
| Messages for one interaction        | 50                                                       |

`@slyng/bot` waits by itself when you go over the limit for requests, and tries again up to six times. After that you get an error with the code `rate_limited`.

Slow mode in a channel applies to bots as well, unless they may manage messages or channels. Answers to commands and buttons aren't slowed down.

## Messages

| What                                | Limit                                                                       |
| ----------------------------------- | --------------------------------------------------------------------------- |
| Text                                | 4,000 characters                                                            |
| Files                               | 10, each up to the site's limit, which is 100 MB unless its host changed it |
| Embeds                              | 10                                                                          |
| Messages it can answer              | 5                                                                           |
| Rows of buttons and menus           | 5                                                                           |
| Messages in one request for history | 100                                                                         |

| Part of an embed | Limit            |
| ---------------- | ---------------- |
| Title            | 256 characters   |
| Description      | 4,096 characters |
| Author           | 256 characters   |
| Footer           | 2,048 characters |
| Fields           | 25               |
| Name of a field  | 256 characters   |
| Value of a field | 1,024 characters |

A poll has a question of up to 300 characters and 2 to 10 different options of up to 100 characters. It runs from 1 to 672 hours, which is 28 days.

## Buttons, menus and forms

| What                                     | Limit                             |
| ---------------------------------------- | --------------------------------- |
| Buttons in a row                         | 5                                 |
| Menus in a row                           | 1, with nothing beside it         |
| Custom ID                                | 100 characters, once in a message |
| Label of a button                        | 80 characters                     |
| Entries in a menu                        | 25                                |
| Label, value and description of an entry | 100 characters each               |
| Placeholder of a menu                    | 150 characters                    |
| Title of a form, and label of a field    | 45 characters                     |
| Fields in a form                         | 5                                 |
| Placeholder of a field                   | 100 characters                    |
| What someone can fill in                 | 4,000 characters                  |

The first answer to an interaction has to come within 3 seconds. After deferring you have 15 minutes.

## Commands

| What                          | Limit                                      |
| ----------------------------- | ------------------------------------------ |
| Commands that work everywhere | 100                                        |
| Commands of one server        | 100                                        |
| Names                         | 32 lowercase letters, numbers, `-` and `_` |
| Descriptions                  | 100 characters                             |
| Options of a command          | 25                                         |
| Choices and suggestions       | 25, with names of up to 100 characters     |

## Calls

A bot can be in 25 calls at once, and once in each channel. The people who run a site can [change that number](/hosting/settings). One call more fails with `too_many_calls`, and the calls the bot is in go on. Calls that a second program with the same bot has joined count too. People can only be in one call at a time.

In each call, a bot sends one picture in the format VP8 and stereo sound in the format Opus, unless you ask for [more](/bots/voice-and-video#several-versions-sound-tracks-and-subtitles). The [player](/bots/voice-and-video#size-and-quality) uses 1280 by 720, 30 frames a second and 2.5 Mbit/s unless you change that.

Your computer and your connection may set a lower limit. Each player encodes its own picture. A [broadcast](/bots/voice-and-video#the-same-in-several-calls) encodes once for all its calls. The upload grows with every call in both cases.

## Accounts

One person can have 25 bots, and a bot can have 5 tokens. Tokens that were replaced and still work for a while don't count.

| What                       | How many                               |
| -------------------------- | -------------------------------------- |
| Sandboxes of a bot         | 10, unless the host set another number |
| Testers of a sandbox       | 25                                     |
| Test servers of one person | 10                                     |
| Teams of one person        | 10                                     |
| People and bots in a team  | 50 people and 25 bots                  |

A sandbox has rate limits of its own, apart from those of the live bot.

## Errors

Every request that fails throws a `SlyngError`. Its `code` is for your program, and its `message` is for you.

```typescript file=index.ts
import { Client, SlyngError } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL! });

client.on('messageCreate', async (message) => {
	if (message.author.bot || message.content !== '!tidy') return;
	try {
		const deleted = await message.channel.purge(10, (m) => m.author.bot);
		await message.reply(`Deleted ${deleted} messages`);
	} catch (error) {
		if (error instanceof SlyngError && error.code === 'forbidden') {
			await message.reply("I'm not allowed to delete messages here.");
			return;
		}
		throw error;
	}
});

client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

When a permission is missing, `error.missing` has its name, such as `MANAGE_MESSAGES`. It is `READ_MESSAGES` when the bot can't see the channel, whatever else it lacks there. A message that mentions everyone without the permission for it is still sent, and the message you get back has `missing` set to `MENTION_EVERYONE`: nobody was notified.

| Code                | What it means                                                                                                                                |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `bad_token`         | The token is wrong or was revoked                                                                                                            |
| `wrong_environment` | The token is for the live bot and the program [expects](/bots/sandboxes#tell-your-program-which-one-it-is) a sandbox, or the other way round |
| `bad_url`           | The `url` you gave the client isn't a web address                                                                                            |
| `insecure_url`      | The address starts with `http://` and isn't your own computer                                                                                |
| `no_bot_api`        | The site has no bot API, or an older one without this request                                                                                |
| `not_ready`         | You asked for something before `client.login()`                                                                                              |
| `destroyed`         | You called `client.destroy()`                                                                                                                |
| `invalid`           | Something in the request isn't right. The message says what                                                                                  |
| `forbidden`         | The bot isn't allowed to do this                                                                                                             |
| `not_found`         | It doesn't exist, or the bot can't see it                                                                                                    |
| `conflict`          | It exists already, or changed at the same moment                                                                                             |
| `too_many_calls`    | The bot is in as many calls as the site allows                                                                                               |
| `rate_limited`      | Too much in a short time, and waiting didn't help                                                                                            |
| `unavailable`       | The site couldn't be reached                                                                                                                 |
| `timeout`           | The site didn't answer within 30 seconds                                                                                                     |
| `server_error`      | Something went wrong on the site                                                                                                             |
| `already_answered`  | This interaction already has its first answer                                                                                                |
| `not_answered`      | You used `editReply()` or `followUp()` before the first answer                                                                               |
| `upload_failed`     | A file couldn't be uploaded                                                                                                                  |
| `voice_unavailable` | The part for calls couldn't be loaded                                                                                                        |

After `unavailable` or `timeout`, the library tries again only when it was reading something. A message is never sent twice by itself. It may have arrived or not, so check before you send it again.

The player for calls has [error codes of its own](/bots/voice-and-video#what-the-player-may-open).
