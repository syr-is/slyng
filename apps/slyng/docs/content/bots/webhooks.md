---
title: Webhooks
description: Post messages into a channel from a script or another service, with one HTTP request and without running a bot.
status: available
since: '1.1'
order: 11
---

A webhook is an address that belongs to one channel. Whatever you send there appears as a message, with a name and a picture you choose. Use it for things like "the backup is done" or "a new version is out". You don't need a bot or a program that keeps running.

## Make one

You need the permission Manage channels, and you have to be able to read the channel.

1. Open the server's settings, then **Webhooks**, and choose **New webhook**.
2. Give it a name, a text channel and, if you like, a picture.
3. Copy the address. You see it only once.

::: warning
The address is the password. Anyone who has it can post in the channel. Keep it in an environment variable or a secret store.
:::

If it leaks, open the webhook's menu and choose **New address**. The old one stops working at once. A channel can have 15 webhooks.

## Send a message

```bash
curl "$SLYNG_WEBHOOK" \
  -H 'content-type: application/json' \
  -d '{"content": "The backup is **done**."}'
```

The same from a program, without any library:

```typescript file=notify.ts
const answer = await fetch(process.env.SLYNG_WEBHOOK!, {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ content: 'The backup is **done**.' })
});
if (!answer.ok) throw new Error(`Slyng answered ${answer.status}: ${await answer.text()}`);
```

The answer has the ID of the new message:

```json
{ "id": "message:8f2k1x" }
```

`content` is the whole message, from 1 to 4,000 characters, with the same formatting that people use. Anything else in the JSON is ignored. A webhook can't send embeds, buttons or files, and it can't change or delete a message later. If you need those, make a [bot](/bots).

## What can go wrong

| Status | Reason                                                                         |
| ------ | ------------------------------------------------------------------------------ |
| `400`  | `content` is missing, empty or too long                                        |
| `404`  | The address is wrong or was replaced, or the webhook was deleted               |
| `429`  | More than 30 messages in a minute. `Retry-After` says how many seconds to wait |

Services that send their own kind of JSON, such as code hosting sites, don't fit this address directly. Put a small script in between that turns what they send into `content`.

## Getting told when something happens in Slyng

Slyng doesn't send webhooks to other services. To react to messages, new members or commands, run a [bot](/bots/quick-start). It gets every event over a connection it makes itself, so it needs no public address.
