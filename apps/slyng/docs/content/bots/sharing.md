---
title: Private and public bots
description: Who can add a bot to a server, how to share yours with an install link, and what that link does on other servers and other sites.
status: available
since: '1.3'
order: 3
---

A new bot is **private**: only you can add it to a server. Make it **public**, and anyone who manages a server on the same Slyng site can add it with a link.

|                                | Private                                | Public                                            |
| ------------------------------ | -------------------------------------- | ------------------------------------------------- |
| Who can add it                 | You, to servers that you manage        | Anyone with the link, to servers that they manage |
| What others see at the link    | "This bot is private or doesn't exist" | Its name, picture, description and permissions    |
| Who can use it once it's added | Everyone in that server                | Everyone in that server                           |

Managing a server means being its owner or having the **Manage Server** permission.

## Share your bot

1. Open `/developers`, choose the bot, then **Install**.
2. Switch on **Public**.
3. Under **Permissions it asks for**, pick what it needs beyond what everyone in a server may do, and press **Save permissions**. Ask for little, because people see the list before they add the bot.
4. Copy the **install link** and post it where people can find it.

The link looks like this, with the bot's [DID](/identity/dids) in it:

```text
https://chat.example/bots/did%3Asyr%3Az6Mk…/install
```

Give the bot a picture and a description under **Profile** first. They are on the page that the link opens.

::: warning
Public means that strangers can put your bot into servers you don't know. They can write to it, send it commands, and use up its [limits](/bots/limits). Check in your code who may use the powerful commands, as in [Commands](/bots/commands).
:::

## Add a public bot to your server

1. Open the link and sign in.
2. Pick a server. The list has the ones that you manage, and those that have the bot already can't be picked.
3. Look at what it asks for, and turn off what you don't want to give.
4. Press **Add bot**.

What you leave on goes into a new role for the bot, which you can change later in the server's settings. You can't give it more than you could give a role yourself. If you turn everything off, it gets no role and can do what everyone can.

The audit log of the server records who added it. If the bot was banned from the server, lift the ban first.

To remove it, kick it like any other member. Its maker can also take it out, under **Servers** on the bot's page.

## Changing your mind

- **Make it private again:** the link stops working for everyone else. The bot stays in the servers that it's already in. To leave one, open **Servers** on the bot's page.
- **Ask for other permissions:** this only changes what the install page shows from now on. In servers that have the bot, somebody has to change its role.
- **Delete the bot:** it leaves every server, and the link stops working.

## On other sites

An install link works on the site where the bot was made. A server on another Slyng site can't add that bot, because a bot's account belongs to one site and [can't move](/bots#what-a-bot-can-see-and-do).

To offer your bot on a second site, make an account for it there, with its own token and link. One program can run both:

```ts
import { Client } from '@slyng/bot';

const sites = [
	{ url: 'https://chat.example', token: process.env.CHAT_TOKEN! },
	{ url: 'https://games.example', token: process.env.GAMES_TOKEN! }
];

for (const { url, token } of sites) {
	const client = new Client({ url });
	client.on('messageCreate', async (message) => {
		if (message.content === '!ping') await message.reply('Pong!');
	});
	await client.login(token);
}
```

If you publish the bot's code, people can also run a copy of their own, with a private bot account on their site.

## Finding public bots

Every site has a page of its public bots at `/bots`. You can search them by name and description and add one to a server you manage. It is also in the menu of a server, as **Find bots**. The bots in the most servers come first. Each one shows who made it and how many servers it is in, but not which.

A bot is only there if its owner, or an admin of its [team](/bots/teams), switches on **On the list of public bots**, under **Install** on the bot's page. It has to be public and have a description. Making the bot private takes it off the list.

An admin of the site can take a bot off the list. Its owner then can't put it back until an admin allows it again. The bot stays in its servers, and its link keeps working.

Slyng 1.3 has no list of public bots to search. A bot is found through its link, so post it on your website or in a server. Being public doesn't mean that anyone has checked the bot. Before you add one, read [what a bot can see and do](/bots#what-a-bot-can-see-and-do).
