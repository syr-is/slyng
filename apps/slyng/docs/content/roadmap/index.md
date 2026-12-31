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

The next release is about **who may do what for whom**. A bot will be able to act for you if you allow it, for as long as you allow it, and everyone can check afterwards who did something.

| Part                                            | What it's for                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------- |
| [Post-quantum keys](/specs/post-quantum)        | Identities, calls and encrypted messages that a quantum computer can't break    |
| [Key trees](/specs/key-trees)                   | Your root key gives limited powers to other keys, and can stay out of daily use |
| [Key status](/specs/key-status)                 | Ending a key, and checking a signature up to the root                           |
| [Bot grants](/specs/bot-grants)                 | A bot asks to know who you are or to act for you, on a clear permission screen  |
| [Signed actions](/specs/signed-actions)         | Every message shows who signed it                                               |
| [Dashboards](/specs/dashboards)                 | A bot's own website, opened inside Slyng                                        |
| [Sign in with Slyng](/specs/sign-in-with-slyng) | The same identity on websites outside Slyng                                     |
| [Credentials](/specs/credentials)               | Proofs about you that you can show elsewhere                                    |
| [Streams](/specs/streams)                       | Several video formats, sound tracks and subtitles, and each viewer picks        |

### Planned order

An arrow means that the second part needs the first.

```mermaid
flowchart TD
    P["Post-quantum keys"] --> T["Key trees"]
    P --> R["Recovery with a backup key"]
    T --> K["Key status"]
    K --> G["Bot grants"]
    K --> A["Signed actions"]
    G --> D["Dashboards"]
    G --> W["Sign in with Slyng"]
    T --> C["Credentials"]
    K --> C
    C -.->|"only for proofs from the root key"| W
    X["Safe frames in the desktop and phone apps"] --> D
    S["Streams"]
```

- Post-quantum keys come first, along with moving the accounts that exist. The [migration plan](/roadmap/post-quantum-migration) has the steps. Everything after that can then use them from the start.
- A backup key for people who lose their root key comes after that. It has no specification yet.
- Key trees are next. Nearly everything else checks keys the way they describe.
- Dashboards also need work on the desktop and phone apps, so that a foreign page can never reach the app itself.
- Sign in with Slyng can start without credentials. Only its strongest proof needs them.
- Streams depend on none of this and can be built alongside.

### Better message search

[Search](/using/messages#search-a-server) works today, and is planned to get faster and do more. It needs none of the parts above. In this order:

1. **Speed.** A text index, and loading one page of results at a time. Today the site reads every matching message for each page, which gets slow on a server with a lot of them.
2. **A better view.** Results beside the chat instead of over it, with pictures, a window for the filters, and a choice of order.
3. **More to search for.** Several people or channels at once, messages with any of the chosen kinds of content, messages by bots or by people, and direct messages that aren't encrypted.

Encrypted conversations go on being searched on your own device, because the site can't read them.

### What isn't known yet about the planned parts

- **The specifications are untested.** They were written before the code. Building them will show mistakes, and each one lists its open questions.
- **Bots need a key of their own.** Today the site throws away a bot's private key when it makes the bot. Asking for a grant needs a signature from the bot, so existing bots will need some way to get a new key.
- **People will have to approve again.** The keys that sites hold today were approved before anyone could pass them on. Whether everyone has to sign in once more isn't decided.
- **The work of checking.** A signature on every message and reaction costs space and time. Nobody has measured it on a large server.
- **What browsers can play.** Support for H.265 differs a lot between browsers and computers, and AV1 has to wait for LiveKit's encryption.

## Not planned

Encryption for group messages and server channels isn't part of 1.4. Neither is moving a bot to another site.

## Have a say

Changing a specification is easiest while it's a text. If something is missing, or looks wrong, [open an issue](https://github.com/syr-is/slyng/issues). Don't describe a way to break in there, since everyone can read it.
