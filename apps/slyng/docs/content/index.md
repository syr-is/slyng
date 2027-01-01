---
title: Slyng docs
description: How to use Slyng, host it, build bots for it, and how its portable identities work.
status: available
since: '1.0'
order: 0
---

Slyng is an open source chat app for communities. It has servers with text and voice channels, direct messages you can encrypt, encrypted calls with screen sharing, and bots. Anyone can host it. Your account is built on a key, which lets you take your profile to another Slyng site and stay the same person.

## I want to use Slyng

You need a browser and an account. [First steps](/start/first-steps) takes you from an empty screen to your first conversation, and [Get the apps](/start/apps) covers Mac, Windows, Linux, iPhone and Android. After that, [Using Slyng](/using) explains each part of the app.

If you wonder why your account has a long name starting with `did:`, read [Identity](/identity).

## I want to host Slyng

[Install Slyng](/hosting) sets up a complete site with Docker Compose. The section also has [every setting](/hosting/settings), [storage](/hosting/storage), [calls](/hosting/calls), [upgrades and backups](/hosting/upgrades) and a [security checklist](/hosting/security).

## I want to build a bot

Start with the [bot quick start](/bots/quick-start). For posting messages from a script or a build server, a [webhook](/bots/webhooks) is enough and needs no bot account.

## I want to write software that works with Slyng

The [specifications](/specs) describe the formats and rules exactly, and the [reference](/reference) lists the HTTP API, the live connection and the bot API. Every page says whether it describes something that works today or something that is only an idea. The [roadmap](/roadmap) shows what is coming.

## I use an AI tool

Point it at [/llms.txt](/llms.txt), a list of all pages in plain Markdown.
