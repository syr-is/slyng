---
title: Reference
description: The interfaces of Slyng in full, with the HTTP API, the WebSocket events, the bot API and the library for bots.
status: available
since: '1.0'
order: 1
---

These pages are for looking things up while you write a program. If you are starting with a bot, read [your first bot](/bots/quick-start) before them.

| Page                                  | Use it when                                                       |
| ------------------------------------- | ----------------------------------------------------------------- |
| [Bot library](/reference/bot-library) | You write a bot in TypeScript or JavaScript                       |
| [Bot API](/reference/bot-api)         | You write a bot in another language, over gRPC                    |
| [HTTP API](/reference/http-api)       | You write an app, or a script that needs one request              |
| [WebSocket](/reference/websocket)     | You write an app that shows new messages and calls as they happen |

To post messages into one channel, a [webhook](/bots/webhooks) is enough.

## Files to download

- [/openapi.json](/openapi.json) describes every request of the HTTP API, for tools that read OpenAPI.
- [/bot.proto](/bot.proto) describes the bot API, for generating a client in your language. It is under the MIT licence.

## How stable this is

The bot API and its library are made for others to build on. The HTTP API and the WebSocket were made for the Slyng apps, and they can change with any release. If you use them, check the release notes before you upgrade.

How identities, encryption and exports work is written down separately, in the [specifications](/specs).
