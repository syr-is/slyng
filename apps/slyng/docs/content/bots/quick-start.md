---
title: Your first bot
description: Make a bot account, keep its token safe, install the library and run a small bot that answers messages.
status: available
since: '1.3'
order: 2
---

You will make a bot that answers `!ping` with "Pong!". You need a Slyng account, a server where you have the Manage server permission, and [Node.js](https://nodejs.org) 22.18 or newer, which can run TypeScript files directly.

## 1. Make the bot account

1. Open `/developers` on your Slyng site, for example `https://chat.example.com/developers`, and choose **New bot**.
2. Give it a name and a username. A username has 3 to 30 letters, numbers, `_` or `-`.
3. Copy the token that appears, or save it as a file. You see it only once.
4. Open **Servers** on the bot's page and add the bot to your server.

The bot is private, so only you can add it anywhere. You can [make it public](/bots/sharing) later.

One person can have 25 bots.

## 2. Install the library

The library is called `@slyng/bot`. It isn't on npm yet, so install the file that comes with each release on GitHub:

```bash
mkdir my-bot && cd my-bot
npm init -y
npm pkg set type=module
npm install https://github.com/syr-is/slyng/releases/latest/download/slyng-bot.tgz
npm install --save-dev typescript @types/node
```

The last line is for your editor, which can then check your code. The bot runs without it.

If you want the newest code instead of a release, [build the library yourself](#building-the-library-yourself).

## 3. Keep the token out of your code

Make a file called `.env` next to your bot:

```ini file=.env
SLYNG_URL=https://chat.example.com
SLYNG_TOKEN=paste-the-token-here
```

::: warning
Whoever has the token controls the bot. Don't put it in your code, in a chat or in a Git repository. Add `.env` to your `.gitignore`.
:::

If a token leaks, open **Tokens** on the bot's page and revoke it. Everything that uses it is disconnected at once. A bot can have five tokens, for example one for each place it runs, and the others go on working. **Replace** gives you a new token and lets the old one work for up to a week more, so you can change it without an outage. For this and for new tokens, Slyng asks for your password.

When other people use your bot, try changes in a [sandbox](/bots/sandboxes) first.

## 4. Write the bot

```typescript file=index.ts
import { Client } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL! });

client.on('ready', () => console.log(`Here as ${client.user?.name}`));

client.on('messageCreate', async (message) => {
	// Without this, two bots could answer each other forever.
	if (message.author.bot) return;
	if (message.content === '!ping') await message.reply('Pong!');
});

client.on('error', (error) => console.error(error));

await client.login(process.env.SLYNG_TOKEN!);
```

Run it:

```bash
node --env-file=.env index.ts
```

It prints "Here as" and the name of your bot. Write `!ping` in a channel of your server and it answers. Stop it with Ctrl+C.

Keep the `error` listener. It tells you when the token was revoked or when one of your own listeners failed. A program without one ends at the first such error.

## If it doesn't start

| What you see                             | What to do                                                                                               |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `bad_token`                              | Copy the token again, or make a new one under **Tokens**.                                                |
| `insecure_url`                           | Use `https://`. Plain `http://` works only for a Slyng on your own computer.                             |
| `no_bot_api`                             | There is no bot API at this address. Check the address and that the site runs Slyng 1.3 or newer.        |
| `unavailable`                            | The site can't be reached. If other parts of it work, its host may need to [let bots in](/hosting/bots). |
| It runs, but doesn't answer in a channel | Check that the bot can read that channel and send messages there.                                        |

## Building the library yourself

You need Git and [pnpm](https://pnpm.io).

```bash
git clone https://github.com/syr-is/slyng.git
cd slyng
pnpm install --filter @slyng/bot...
pnpm --filter @slyng/bot... build
pnpm --dir packages/ts/bot pack --out slyng-bot.tgz
```

Then run `npm install` in your bot's folder with the path of that file, such as `npm install ../slyng/packages/ts/bot/slyng-bot.tgz`.

To develop against a Slyng that runs from source on the same computer, use `http://localhost:5179` as the `url`.

## Next

A bot that reads every message for `!ping` works, but [commands](/bots/commands) are easier for people to find, and Slyng checks what they type for you.
