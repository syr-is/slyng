---
title: Roadmap
description: What Slyng 1.4 has, which ideas are still drafts, and what isn't planned.
status: available
since: '1.3'
order: 0
---

This page says what you can use now and what comes next. There are no dates, because they would be guesses.

## In 1.4

The current release has two halves: keys made to hold up against quantum computers, and a better chat app.

- **[Post-quantum keys](/specs/post-quantum)** protect new accounts, calls and encrypted messages. [Older accounts can move](/roadmap/post-quantum-migration) to a new ID when the site's admin allows it.
- **[Search](/using/messages#search-a-server)** is faster, stays beside the chat and has more filters. It works in direct messages and groups too.
- **[Streams](/specs/streams)** come in several qualities and formats, with sound tracks and subtitles, and each viewer picks. Live ones can be [rewound](/using/calls#rewind-a-live-stream) by a few minutes.
- **[Dashboards](/bots/dashboards)** are a bot's own website, opened inside Slyng.
- **[Sign in with Slyng](/bots/sign-in)** lets people sign in to other websites with their account on a Slyng site.
- **[Bots that act for you](/using/servers#let-a-bot-act-for-you)** ask first, on a clear screen, and everyone sees what they did.
- **[A list of public bots](/bots/sharing#finding-public-bots)** on every site, for bots whose owners want to be found.
- **[Sandboxes](/bots/sandboxes)** and **[teams](/bots/teams)** let people make a bot together without touching the live one.
- **Bots in many calls** play something else in each, or [the same in all of them](/bots/voice-and-video).
- **[Bots in Python](/bots/python)**, with the same core as the library for TypeScript.
- **[Permissions](/using/roles)** for embeds, files and speaking now count, moderators can mute and deafen people in calls, and errors say which permission is missing.
- **[Signed actions](/specs/signed-actions)**: messages and moderation are signed by the device that did them, and everyone can look at who signed.

It builds on 1.3, which brought [bots](/bots) with commands, buttons and calls, message requests, and these docs.

Search has no text index, although one was planned. In tests with SurrealDB 2.6 it took far too long to build, left out messages without saying so while it was being built, and made most messages fail that were sent at the same moment.

## Drafts

Bots that act for you, signed actions and Sign in with Slyng work on one site. What goes beyond that site is still an idea. These drafts aren't scheduled, because some questions have to be answered first: how someone gets back an identity whose key is lost, and how an identity moves to another home. The texts are here so that people can comment on them.

| Draft                                                            | What it's for                                                                    |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [Keys checked across sites](/specs/key-trees)                    | A home that keeps your whole tree, publishes its state and can name further keys |
| [Asking other hosts](/specs/key-status#asking-a-host)            | Checking a signature that was made on another site, up to the root               |
| [Grants from other homes](/specs/bot-grants)                     | A bot that acts for someone whose account is on another site                     |
| [The root identity](/specs/bot-grants#signing-with-the-root-key) | Proof from your root key for a bot, or for a website with the scope `slyng.root` |
| [Credentials](/specs/credentials)                                | Proofs about you that you can show elsewhere                                     |

A backup key for a lost root key belongs here as well. It has no text yet.

## Not planned

There is no plan yet for encrypting group messages and server channels, or for moving a bot to another site.

## Have a say

Changing a specification is easiest while it's a text. If something is missing, or looks wrong, [open an issue](https://github.com/syr-is/slyng/issues). Don't describe a way to break in there, since everyone can read it.
