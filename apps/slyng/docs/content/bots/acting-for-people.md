---
title: Act for people
description: Ask someone whether your bot may write, react or moderate in their name, and sign what it does for them with @slyng/bot.
status: available
since: '1.4'
order: 13
---

A bot normally acts as itself, with the roles that a server gives it. It can also ask a person to let it do certain things in their name, such as posting their scores. The person picks what to allow, in which servers and for how long, and can end it at any time. Everyone sees "Ines, through Scorekeeper" on what the bot sends for her.

The exact rules are in [bot grants](/specs/bot-grants). This page shows how to do it with `@slyng/bot`.

## Give the bot a key

A bot needs a key of its own before it can ask. There are two ways to get one:

- **In the browser.** Open `/developers`, choose the bot, then **Key**, and press **Create key**. Your browser makes it and shows it once. The site only gets the public half.
- **In a program.** Call `newBotKey()` once and keep what it gives you. The client registers it the first time it needs it.

```js
import { Client } from '@slyng/bot';

const client = new Client({
	url: 'https://chat.example.com',
	key: process.env.SLYNG_KEY
});
```

Keep the key where you keep the token, and out of your code. If somebody else may have it, replace it on the same page and say since when. The bot token can only register the first key, so someone who steals the token can't swap the key. Slyng asks for your password when you register a key on that page.

With a key, the client also signs what the bot does as itself, when it knows enough about the channel and the message. Without one, the bot works as before, but it can't ask people for anything.

## Ask someone

```js
const request = await client.requestGrant({
	person: user,
	abilities: [
		{ id: 'messages.send', why: 'To post your scores', required: true },
		{ id: 'reactions.*', why: 'To cheer when a friend wins' }
	],
	days: 30
});

await user.send({
	content: 'Shall I post your scores for you?',
	components: [new RowBuilder(request.button('Choose what to allow'))]
});

const { grant } = await request.answer();
await saveSomewhereSafe(user.id, grant);
```

- The button opens a page of the site. Only the person you asked can answer there. If the bot has a website, you can also send them to `request.url`.
- A request lasts 10 minutes. `answer()` throws a `GrantError` with the code `request_refused` if they say no, and a `SlyngError` with `timeout` if they don't answer.
- After a refusal you can't ask the same person again for an hour.
- They can turn off everything that isn't `required`, so look at `grant.abilities` and `grant.servers`.
- The reasons are shown as your words. Ask for little, and ask when people can see why you need it.

`grant` is plain data that you can store as JSON. It contains a private key that was made only for this person. **Keep it as safe as the token.**

All abilities are [in this table](/specs/bot-grants#abilities).

## Act for them

```js
const ines = client.as(grant);

const message = await ines.channels.send(channel, 'I won 3 to 1');
await ines.channels.edit(message, 'I won 3 to 2');
await ines.channels.react(other, '👍');
await ines.servers.timeout(server, member, 10 * 60_000, 'Spam');
```

Each call is signed with the key of the grant, and the site checks that the signature fits exactly what is asked. The bot can never do more than the person may do at that moment, or go into an encrypted conversation.

| Under      | What it can do                                                                                                                                                   |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `channels` | `send`, `edit`, `delete`, `remove`, `pin`, `unpin`, `react`, `removeReaction`, `vote`, `startThread`, `editThread`, `fetchMessages`, `fetchMessage`, `fetchPins` |
| `directs`  | `fetch`, `open`                                                                                                                                                  |
| `servers`  | `fetch`, `kick`, `ban`, `unban`, `timeout`, `edit`, `createChannel`, `editChannel`, `deleteChannel`, `orderChannels`, and the same for categories and roles      |

- `edit` and `delete` only work on messages that this bot sent for them. `remove` is for a moderator who takes down somebody else's message.
- `timeout` with `null` instead of a time ends it.
- `createRole` and `editRole` can set a name and a colour for someone, but no permissions. Those would stay after the grant has ended.
- To edit a message later, keep its `id`, `channelId` and `actionId`. The last one changes with each edit.
- For a channel that the bot can't see itself, pass `{ id, serverId }`. Without the server it counts as a direct message.
- Embeds, buttons and menus are only for the bot itself.

## Only know who they are

Leave out `abilities` if you only want to recognise someone:

```js
const request = await client.requestGrant({ person: user, identity: 'server' });
const { person } = await request.answer();
console.log(person.id, person.server.roles);
```

| `identity` | What you get                                                                           |
| ---------- | -------------------------------------------------------------------------------------- |
| `private`  | An ID that is only the same for your bot. This is what you get if you don't say        |
| `server`   | The same ID, with their name, picture, nickname and roles in one server that they pick |
| `site`     | Their DID on this site                                                                 |

`person.statement` is the same signed by the site, for when somebody else has to check it.

## When it ends

```js
client.on('grantEnding', ({ grantId, expiresAt }) => remindThem(grantId, expiresAt));
client.on('grantEnded', ({ grantId, code }) => forget(grantId));
```

`grantEnding` comes 3 days before. Nothing is extended by itself, so ask again. `grantEnded` comes when it runs out or the person ends it under **Settings → Connections**. The bot may be offline at that moment, so also handle the error of the next call:

```js
try {
	await client.as(grant).channels.send(channel, text);
} catch (error) {
	if (!(error instanceof GrantError)) throw error;
	if (['grant_revoked', 'grant_expired', 'grant_not_found'].includes(error.grantCode)) {
		await forget(grant.id);
	}
}
```

Import `GrantError` from `@slyng/bot`. Its `grantCode` is one of the [codes in the specification](/specs/bot-grants#errors).

A server can switch off **Bots may act for members**, and so can the admins of the site. Then you get `server_not_allowed`.

## In another language

The [bot API](/reference/bot-api#acting-for-people) describes the requests, and [signed actions](/specs/signed-actions) describes what to sign.

The [ping bot](https://github.com/syr-is/slyng/tree/main/packages/ts/bot/examples/ping) has a small command that does all of this.
