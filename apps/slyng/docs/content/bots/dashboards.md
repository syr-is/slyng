---
title: Dashboards
description: Give your bot a web page that opens inside Slyng, find out who opened it, and check that on your server.
status: available
since: '1.4'
order: 12
---

A dashboard is a page on your own website that people open from Slyng: the settings of your bot, the board of a game, statistics about a server. It opens in a channel, in a call your bot is in, in direct messages with it, or in a tab of the browser.

You need a website with `https`, on a domain that isn't the one of the Slyng site. The page runs in a locked frame. It can't open windows, use the camera or microphone, or see anything of Slyng.

The [example](https://github.com/syr-is/slyng/tree/main/examples/dashboard) is a small one that is complete. This page explains its parts.

## Add it to your bot

1. Open `/developers`, choose the bot, then **Dashboard**.
2. Enter a name and the address, and switch on where it opens.

| Where           | Who can open it                                                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Channels        | Everyone who sees the channel. Someone with **Manage Channels** creates it, with the type **Dashboard**, once your bot is in there |
| Calls           | Everyone in a call with your bot                                                                                                   |
| Direct messages | Whoever writes with your bot                                                                                                       |

To try it on your own computer first, use a [sandbox](/bots/sandboxes). Its address can start with `http://localhost`. If you run Slyng itself on your computer, every bot can use that.

People see your domain before they open it. If you move the dashboard to another domain or port, everyone is asked again, and nobody shares their profile with it anymore.

## The page

Slyng opens your address and adds `site` to it. Your page says hello to the window around it, and gets a private channel to talk over. Copy [`slyng-dashboard.js`](https://github.com/syr-is/slyng/blob/main/examples/dashboard/slyng-dashboard.js) from the example, which does the checks:

```js
import { connect } from './slyng-dashboard.js';

// From your own server, which keeps the nonce for this browser
const { nonce } = await (await fetch('/start', { method: 'POST' })).json();

const app = await connect(['https://chat.example'], nonce, (message) => {
	if (message.type === 'theme') applyColors(message);
});
applyColors(app.init.theme);
await sendToYourServer(app.init.statement);
```

`connect` takes the sites that your bot is on. After that you can ask for things:

| Request                                     | What happens                                                             |
| ------------------------------------------- | ------------------------------------------------------------------------ |
| `app.request('link.open', { url })`         | Slyng shows the address, asks, and opens it in a tab. `https` only       |
| `app.request('profile.request', { nonce })` | The person is asked who they are. If they agree, you get a new statement |
| `app.request('statement.new', { nonce })`   | A new statement, for a new session                                       |
| `app.close()`                               | Closes the dashboard                                                     |

A request that fails has one of the [error codes](/specs/dashboards#errors) as its message, such as `refused`. After a no, you can't ask who someone is again for an hour.

## Who opened it

The statement says who opened the page, signed by the site. Check it on your server. A check in the page proves nothing, because the person controls their browser.

```js
import { verifyDashboardLaunch } from '@slyng/bot/dashboard';

const launch = await verifyDashboardLaunch(statement, {
	site: 'https://chat.example',
	audience: 'https://dash.example',
	bot: client.user.id,
	nonce
});
```

It checks the signature with the site's key, that the statement is for your dashboard and your bot, the nonce, and the time. If something is wrong, it throws a `LaunchError` with a `code`: `invalid`, `wrong_site`, `wrong_audience`, `wrong_bot`, `wrong_nonce`, `expired`, `unknown_key` or `bad_signature`.

| Field                     | What it is                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------- |
| `private_id`              | The person. It is the same each time, but other bots get another one, and so do other sites       |
| `surface`                 | `channel`, `call` or `dm`                                                                         |
| `server_id`, `channel_id` | Where it was opened. Not in direct messages, as that would say who opened it                      |
| `profile`                 | `did`, `username`, `display_name` and `avatar`, only if they agreed. All but `did` can be missing |

Take the bot's ID from the connected client, or from the statement of a bot you know. It changes once, when Slyng 1.4 gives accounts [new IDs](/specs/post-quantum). `private_id` stays the same.

- Make a new nonce for each statement, keep it on your server, and delete it as soon as it was used.
- Then make a session of your own. Many browsers block cookies in frames, so keep a token in the page's memory, or use a cookie with `Partitioned; Secure; SameSite=None`.
- The statement is a snapshot. Before you do something that needs a role, look the member up with your bot.

## Before you publish it

- Let only the sites your bot is on frame the page, with `Content-Security-Policy: frame-ancestors https://chat.example`. Send `frame-ancestors 'none'` on every other page.
- Don't send `X-Frame-Options`.
- Don't count on cookies or storage from last time. The desktop and phone apps forget them when the dashboard closes. `private_id` is how you recognise someone.
- Don't put frames of other websites into your page. The desktop app doesn't load them on macOS and Linux.
- Try it at 320 pixels wide, with a keyboard, and in light and dark. The desktop app opens it in a window of its own, and the phone apps in a sheet.

The [specification](/specs/dashboards) has every message and rule.
