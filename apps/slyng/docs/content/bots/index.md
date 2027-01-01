---
title: Bots
description: What bots can do in Slyng, how they get access to a server, and where to start when you want to make one or add one.
status: available
since: '1.3'
order: 1
---

A bot is an account that a program uses. It can write messages, answer commands, show buttons and forms, help with moderation, and join calls to play sound and video. The program runs on a computer you choose, for example your own at home, and connects to the Slyng site.

To make one, start with [your first bot](/bots/quick-start). It takes a few lines of TypeScript or JavaScript, or of [Python](/bots/python).

## What a bot can see and do

A bot gets the same treatment as a person. It is a member of the servers it was added to, and [roles](/using/roles) decide what it may do there. It sees the messages of every channel it can read, and it can open the direct messages people have with it.

There is no list of events to ask for when it connects. To keep a bot away from a channel, take away its permission to read that channel.

A bot differs from a person in a few ways:

- It has a token instead of a password. Nobody can sign in to the app as the bot.
- It can't join a server through an invite. Someone who may manage the server adds it.
- It can write first only to people it shares a server with. The message waits in their message requests until they accept it.
- Direct messages with a bot can't be end-to-end encrypted. The apps and the server can read them, so don't ask people for secrets there.
- It has a [DID](/identity/dids) on the site it was made on, and it can't move to another site.

Calls are end-to-end encrypted for bots too. A bot in a call has the keys, so whoever runs it can hear and see that call.

## Adding someone else's bot

If the bot is [public](/bots/sharing), open the install link its maker gave you and pick a server. You need the Manage server permission there. The page shows which permissions the bot asks for, and you can turn off any of them. The ones you leave on go into a role made for the bot, and it can never get more than you could give yourself.

The bot also has everything that everyone in your server may do. To see or change what it has later, open the roles in the server's settings. To remove it, kick it like any other member.

::: note
A bot is run by whoever made it, on their own computer. The site can't check what it does with the messages it reads. Add bots whose maker you trust, and give them only what they need.
:::

## Making your own

| You want to                                | Read                                           |
| ------------------------------------------ | ---------------------------------------------- |
| Get a bot running                          | [Your first bot](/bots/quick-start)            |
| Let other people add your bot              | [Private and public bots](/bots/sharing)       |
| Add commands such as `/roll`               | [Commands](/bots/commands)                     |
| Use buttons, menus and forms               | [Buttons, menus and forms](/bots/interactions) |
| Send files, embeds and polls, and react    | [Messages](/bots/messages)                     |
| Play sound or video in a call              | [Sound and video](/bots/voice-and-video)       |
| Play a list of television channels         | [IPTV bot](/bots/iptv)                         |
| Keep it running at home or on a server     | [Running a bot](/bots/hosting)                 |
| Try changes without touching the live bot  | [Sandboxes](/bots/sandboxes)                   |
| Make bots together with others             | [Teams](/bots/teams)                           |
| Know how much and how often                | [Limits and errors](/bots/limits)              |
| Post messages from a script, without a bot | [Webhooks](/bots/webhooks)                     |
| Write it in Python                         | [Bots in Python](/bots/python)                 |
| Look up a class or method                  | [Bot library](/reference/bot-library)          |
| Write a bot in yet another language        | [Bot API](/reference/bot-api)                  |

If you host your own Slyng and bots can't connect, see [bots on your site](/hosting/bots).

A bot can also have a [dashboard](/bots/dashboards), which is a web page of its own that opens from Slyng. People can also [sign in](/bots/sign-in) to a website of yours outside Slyng. Every site has a [list of public bots](/bots/sharing#finding-public-bots).

A bot acts as itself. It can also ask people to let it [act for them](/bots/acting-for-people).
