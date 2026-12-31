---
title: Dashboards
description: How a bot's own website opens inside a chat app, what it may find out, and how it is kept away from everything else.
status: planned
since: '1.4'
order: 5
spec: '0.1'
---

A dashboard is a web page that belongs to a bot. It could show the settings of a music bot, the board of a game, or statistics about a server. It runs on the **creator's own website**, and the app shows it in a frame. On this page, "the site" always means the chat site that the bot is on, and never the creator's website.

People can open one from:

- a channel that an admin added for it
- a call that the bot is in
- their direct messages with the bot
- the creator's website, outside the app, with [Sign in with Slyng](/specs/sign-in-with-slyng)

A dashboard is somebody else's website. So this specification is mostly about what it can't do.

## Registering one

The creator adds it to the bot on the site's page for developers:

| Setting    | Meaning                                                   |
| ---------- | --------------------------------------------------------- |
| `name`     | Up to 40 characters, shown above the frame                |
| `url`      | The page to open. `https` only                            |
| `origin`   | Taken from `url`. The only origin the frame may ever have |
| `surfaces` | Where it can open: any of `channel`, `call` and `dm`      |

- `origin` MUST differ from every origin of the site. It SHOULD be on a different domain altogether, because subdomains can share cookies.
- When the creator changes the origin, everyone gets the first-time screen again.

**In a server**, someone who may manage channels adds a dashboard channel and picks an installed bot. Roles decide who sees that channel, as with any other. If the bot is removed, the channel says so and opens nothing.

## Opening it

Nothing loads until the person asks for it. The first time, the app shows a screen of its own:

- the bot's name and picture, the dashboard's name, and its domain
- that this site is run by the bot's creator, who will see the person's IP address as any website does
- that it can recognise them when they come back, and doesn't learn who they are

Only after **Open** does the frame load. Seeing a dashboard channel, joining a call or getting a message MUST NOT load anything from the creator's site.

```mermaid
sequenceDiagram
    participant P as Person
    participant S as App
    participant A as Site
    participant D as Dashboard
    participant B as Its server
    P->>S: Open
    S->>D: Loads the frame
    D->>S: hello, with a nonce
    S->>A: Asks for a statement
    A-->>S: Signed, for this dashboard only
    S->>D: init, with a private channel
    D->>B: The statement
    B->>B: Checks signature, audience, nonce
    B-->>D: Its own session
```

## The frame

The app never frames the dashboard directly. It frames a small page of the site, the **wrapper**, and the wrapper frames the dashboard. The wrapper has a policy for this one dashboard:

```text
Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self';
  frame-src https://dash.example; frame-ancestors 'self'
```

`frame-src` also stops the frame from moving on to another origin later. The inner frame looks like this:

```html
<iframe
	src="https://dash.example/slyng?site=https%3A%2F%2Fchat.example"
	sandbox="allow-scripts allow-same-origin allow-forms"
	allow="camera 'none'; microphone 'none'; geolocation 'none'; display-capture 'none'"
	referrerpolicy="no-referrer"
></iframe>
```

- `allow-same-origin` lets the dashboard keep its own origin, which the checks below need. It is only safe because that origin is never the site's. An app MUST refuse to open a dashboard where they are equal.
- Every page of the site except the wrapper MUST send `frame-ancestors 'none'`, so that a dashboard can't put the site into a frame of its own.
- `allow-top-navigation`, `allow-popups`, `allow-modals` and `allow-downloads` MUST NOT be set. The dashboard can't replace the app, open windows, or show browser dialogs.
- Camera, microphone, screen and location are off, and there is no way to ask for them in this version.
- The address MUST NOT contain a session, a token, or anything about the person.

### What people see around it

Above the frame, drawn by the app and never covered by the dashboard, are the bot's name and picture, the full domain, and buttons to reload, to see permissions, and to close. A domain with letters from several alphabets is shown in its `xn--` form. The frame can't fill the screen, so this bar is always there.

### Desktop and phone apps

Slyng's apps are built with Tauri. The page in them can call native commands, and one of those returns the session. A dashboard that reached them could take over the account. The apps have no permission for remote pages today, but they also have no content security policy, and nobody designed them with foreign frames in mind. So:

- An app MUST NOT put a dashboard, or the wrapper, into the webview that has native commands.
- On desktop it MUST open the wrapper from the site in a separate webview without any capability, and the app MUST refuse commands from that webview whatever address it shows.
- That webview isn't signed in, and MUST NOT be given a session. The app gets a ticket from the site and opens the wrapper with it. A ticket works once, within a minute, and only lets the wrapper ask for statements for this person and this dashboard.
- Where a separate webview isn't possible, the app MUST open the wrapper in the system's browser.
- The apps MUST get a content security policy that allows no foreign frames before any of this ships.
- A test MUST load a hostile page this way on every system and show that it reaches no command.

## Shaking hands

Messages between windows can come from anyone, so the first two are checked carefully, and the rest go over a private `MessageChannel`.

1. The dashboard reads `site` from its address. It MUST check that this is a site where its bot is registered. Then it sends `hello` to its parent, with that exact site as the target origin and never `*`:

```json
{
	"type": "slyng.dashboard.hello",
	"versions": ["0.1"],
	"nonce": "ZGFzaGJvYXJkLW5vbmNl"
}
```

2. The wrapper MUST check that `event.source` is its own frame's window and that `event.origin` is exactly the registered origin. It answers with `init` and one end of a new `MessageChannel`, again with the exact target origin.
3. The dashboard MUST check that `event.source` is its parent and `event.origin` is the site.
4. From then on, both only listen to the channel.

If there is no `hello` within 10 seconds, the app shows that the dashboard didn't answer. A second `hello`, as after a reload, starts over with a new channel and a new statement, and closes the old one.

## Messages

Every message is an object with a `type`. Requests have an `id` that the answer repeats.

| From      | `type`          | Members                                            | Meaning                                             |
| --------- | --------------- | -------------------------------------------------- | --------------------------------------------------- |
| App       | `init`          | `version`, `site`, `statement`, `theme`, `context` | Everything it needs to start                        |
| App       | `theme`         | `mode`, `colors`, `font_scale`, `reduced_motion`   | The person changed how the app looks                |
| App       | `context`       | `surface`, `language`, `visible`                   | Something about where it is shown changed           |
| App       | `resize`        | `width`, `height`                                  | The space there is now                              |
| App       | `closing`       | `reason`                                           | It is about to go. There is a second to save        |
| Dashboard | `resize`        | `height`                                           | How tall it would like to be. The app may ignore it |
| Dashboard | `link.open`     | `id`, `url`                                        | Open a link outside                                 |
| Dashboard | `grant.request` | `id`, `request`                                    | Ask for permissions                                 |
| Dashboard | `statement.new` | `id`, `nonce`                                      | Get a new statement                                 |
| Dashboard | `close`         |                                                    | Close the dashboard                                 |
| Both      | `result`        | `id`, and `value` or `error`                       | The answer to a request                             |

The `init` message looks like this:

```json
{
	"type": "init",
	"version": "0.1",
	"site": "https://chat.example",
	"statement": { "type": "slyng.dashboard-launch/0.1" },
	"theme": {
		"mode": "dark",
		"colors": { "background": "#111214", "text": "#f2f3f5", "accent": "#5b8cff" },
		"font_scale": 1,
		"reduced_motion": false
	},
	"context": { "surface": "call", "language": "en", "visible": true }
}
```

- Both sides MUST check every message against its schema, and ignore an unknown `type`, unknown members, or anything over 16 KB.
- The wrapper MUST stop listening for a while if it gets more than 20 messages in a second.
- Colours are for looks. They MUST be the ones of the theme and nothing that identifies a person.
- `link.open` takes `https` addresses only. The app shows the whole address and asks before it opens it in a new tab.
- **There is no message that reads or does something on the site.** The bot does that over its own API, with its own roles or with a [grant](/specs/bot-grants).

## Who opened it

The statement is signed by the site, with a key from its own DID document, as for [receipts](/specs/key-status#receipts-when-it-really-happened):

```json
{
	"type": "slyng.dashboard-launch/0.1",
	"site": "https://chat.example",
	"site_key": "z6Mk…",
	"audience": "https://dash.example",
	"bot": "did:syr:z6Mk…",
	"private_id": "pid_…",
	"surface": "channel",
	"nonce": "ZGFzaGJvYXJkLW5vbmNl",
	"issued_at": "2027-02-10T12:00:00Z",
	"expires_at": "2027-02-10T12:05:00Z",
	"signature": "z…"
}
```

`private_id` is the same each time this person opens something of this bot, and different for every other bot. It is all a dashboard gets without asking.

If the person has approved more for this bot, the site adds what the [identity](/specs/bot-grants#four-ways-to-know-someone) covers:

| Approved identity | Members added                                                                      |
| ----------------- | ---------------------------------------------------------------------------------- |
| `server`          | `server`, `channel`, `roles` and `profile`, only in a server that the grant covers |
| `site`            | `did`                                                                              |
| `root`            | Nothing. A proof from the root key is asked for separately, each time              |

The dashboard's **server** MUST check, before it trusts any of it:

1. The signature, with a key listed under `authentication` at `/.well-known/did.json` of a site where the bot is registered
2. `audience` is its own origin, and `bot` is its own bot
3. `nonce` is one it made for this browser and hasn't seen used
4. The time is between `issued_at` and `expires_at`, which are at most 5 minutes apart

Then it makes a session of its own. Many browsers block cookies in a frame from another site, so it needs a cookie with `Partitioned; Secure; SameSite=None`, or a token that it keeps in memory.

The statement is a snapshot. Before a dashboard does something that needs a role, its server MUST ask the site again over the bot API, since the person could have lost that role a minute ago.

A dashboard MUST NOT get, and MUST NOT ask for, a session of the site, a password, or a recovery code. If you see one doing that, report the bot.

## Asking for more

1. The dashboard asks its own server, which signs a [grant request](/specs/bot-grants#asking) with the bot's own key. `person` is the `private_id` of the session.
2. The dashboard passes it on with `grant.request`. The wrapper doesn't look inside.
3. The site checks it, and the app shows its permission screen **outside** the frame, in the app itself. The dashboard is hidden while it's open. The buttons do nothing for the first half second, so that a click meant for the dashboard can't hit them.
4. The bot gets the grant over its own connection. The dashboard only gets `granted` or `refused`, and the `state` it sent.
5. After that it can ask for a new statement.

## For creators

Let only the sites where your bot is registered frame your page, and only that page:

```text
Content-Security-Policy: frame-ancestors https://chat.example
```

- Send `frame-ancestors 'none'` on every other page, above all on your sign-in and admin pages.
- Don't use `X-Frame-Options` for this. It can't name another site.
- Treat every message and statement as text from a stranger until you've checked it.
- Change things only after a request with your own session and your own protection against forged requests.
- Make it work at 320 pixels wide, with a keyboard, and in both light and dark.

## Errors

| Code                  | When                                                             |
| --------------------- | ---------------------------------------------------------------- |
| `unsupported_version` | No version in `hello` is one that the app knows                  |
| `invalid_message`     | A request didn't fit its schema                                  |
| `too_many_messages`   | More than 20 in a second                                         |
| `not_registered`      | The bot has no dashboard with this origin, or not for this place |
| `bot_not_here`        | The bot isn't in this server, call or conversation anymore       |
| `refused`             | The person said no, or closed the screen                         |
| `too_soon`            | They said no less than an hour ago                               |
| `invalid_link`        | The address isn't `https`                                        |

## Security

- **A dashboard that turns bad** knows the private ID, the IP address, and what the person approved or typed into it. It can't read the app's page, act as the person, or leave its frame.
- **A page that pretends to be the app.** A dashboard can draw a fake sign-in form. The bar with the domain helps, and people who look closely will notice. It won't stop everyone.
- **A stolen statement** works for one dashboard, for minutes, and only for someone who also has the nonce's browser session.
- **A dishonest site** can state anything about its own people. A dashboard MUST keep people from different sites apart, and never treat a `private_id` as valid across sites.

## Open questions

- A dashboard in a call can't tell that two people are in the same call unless they share their `server` identity. Should there be a private ID for places too?
- Can the separate webview be shown inside the main window on every desktop system, or does it need a window of its own?
- Should a server be able to approve the `server` identity for all its members in a dashboard channel? It would save a screen, and it would decide for people who weren't asked.
- Will games need sound, full screen or the microphone enough to be worth the risk?

## Changes

- **0.1**: first version.
