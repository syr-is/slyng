---
title: Roadmap
description: What Slyng 1.3 has, what is planned for 1.4, how those parts depend on each other, and what nobody knows yet.
status: available
since: '1.3'
order: 0
---

This page says what you can use now and what comes next. There are no dates, because they would be guesses.

## In 1.3

The current release is mostly about bots.

- **[Bots](/bots)** connect to a Slyng site from anywhere, over [gRPC or HTTP](/reference/bot-api). A [library for Node](/bots/quick-start) does most of the work.
- **[Commands](/bots/commands), [buttons, menus and forms](/bots/interactions)**, with answers that only one person sees.
- **[Bots in calls](/bots/voice-and-video)** hear and play sound and video. Calls stay end-to-end encrypted. There is an [example that plays lists of channels](/bots/iptv).
- **A page for developers** at `/developers` on every site, with several tokens per bot and links to [install public ones](/bots/sharing).
- **Message requests**: a first message from a stranger waits until you accept it.
- **These docs**, with the exact rules for [call keys](/specs/call-keys), [encrypted messages](/specs/encrypted-messages) and [account exports](/specs/exports).

It builds on what came before: servers and roles, threads and polls, group messages, encrypted calls and direct messages, two-factor sign-in, account recovery, and apps for desktop and phone.

## Planned for 1.4

The next release has two halves: keys that a quantum computer can't break, and a better chat app.

| Part                                                    | What it's for                                                                                   |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| [Post-quantum keys](/specs/post-quantum)                | New IDs with two root keys, and calls and encrypted messages that can't be opened later         |
| [Search](#better-message-search)                        | Faster, beside the chat, with more filters                                                      |
| [Streams](/specs/streams)                               | Several video formats, sound tracks and subtitles, and each viewer picks                        |
| [Dashboards](/specs/dashboards)                         | A bot's own website, opened from Slyng                                                          |
| [Bot permissions and a list](#bot-permissions-and-list) | Errors that say what is missing, permissions that all have an effect, and a list of public bots |

Existing accounts move to the new IDs too. The [migration plan](/roadmap/post-quantum-migration) says what people keep and what changes for them.

### Bot permissions and list

- An error says which permission is missing, so that a bot can tell people.
- Permissions that had no effect until now get one: embedding links, attaching files, speaking, and muting or deafening others in a call.
- A bot can say which permissions a command needs. The install page warns which ones won't work, and using one where the bot lacks a permission says so.
- Every site gets a list of public bots that people can search. A bot is only in it if its owner says so.

### Better message search

[Search](/using/messages#search-a-server) works today, but reads every message of the site for each page, which gets slow. The new one does this:

1. **Speed.** Messages are read in order of time, one channel at a time, and only until a page is full. With 200,000 messages, a common word took 0.1 seconds instead of 2.5. Looking for something that isn't there in 100,000 messages still takes about 3 seconds, but shows how far it has got.
2. **A better view.** Results beside the chat instead of over it, with pictures, a window for the filters, and a choice of order.
3. **More to search for.** Several people or channels at once, messages with any of the chosen kinds of content, messages by bots or by people, and direct messages and groups that aren't encrypted.

There is no text index, although one was planned. In tests with SurrealDB 2.6 it took far too long to build, left out messages without saying so while it was being built, and made most messages fail that were sent at the same moment.

Encrypted conversations go on being searched on your own device, because the site can't read them.

### What isn't known yet about the planned parts

- **The specifications are untested.** They were written before the code. Building them will show mistakes, and each one lists its open questions.
- **What browsers can play.** Support for H.265 differs a lot between browsers and computers, and AV1 has to wait for LiveKit's encryption.

## Drafts

These are ideas about **who may do what for whom**. They aren't scheduled, because some questions have to be answered first: how someone gets back an identity whose key is lost, and how an identity moves to another home. The texts are here so that people can comment on them.

| Draft                                           | What it's for                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------- |
| [Key trees](/specs/key-trees)                   | Your root key gives limited powers to other keys, and can stay out of daily use |
| [Key status](/specs/key-status)                 | Ending a key, and checking a signature up to the root                           |
| [Bot grants](/specs/bot-grants)                 | A bot asks to know who you are or to act for you, on a clear permission screen  |
| [Signed actions](/specs/signed-actions)         | Every message shows who signed it                                               |
| [Sign in with Slyng](/specs/sign-in-with-slyng) | The same identity on websites outside Slyng                                     |
| [Credentials](/specs/credentials)               | Proofs about you that you can show elsewhere                                    |

A backup key for a lost root key belongs here as well. It has no text yet.

## Not planned

Encryption for group messages and server channels isn't part of 1.4. Neither is moving a bot to another site.

## Have a say

Changing a specification is easiest while it's a text. If something is missing, or looks wrong, [open an issue](https://github.com/syr-is/slyng/issues). Don't describe a way to break in there, since everyone can read it.
