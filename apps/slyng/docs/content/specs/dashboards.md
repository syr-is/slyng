---
title: Dashboards
description: How a bot's own website opens inside a chat app, what it may find out, and how it is kept away from everything else.
status: available
since: '1.4'
order: 5
spec: '0.1'
---

A dashboard is a web page that belongs to a bot. It could show the settings of a music bot, the board of a game, or statistics about a server. It runs on the **creator's own website**, and the app shows it in a frame. On this page, "the site" always means the chat site that the bot is on, and never the creator's website.

People can open one from:

- a channel that an admin added for it
- a call that the bot is in
- their direct messages with the bot
- a tab of their browser

A dashboard is somebody else's website. So this specification is mostly about what it can't do.

## Registering one

The creator adds one website to the bot, on the site's page for developers:

| Setting    | Meaning                                                   |
| ---------- | --------------------------------------------------------- |
| `name`     | Up to 40 characters, shown above the frame                |
| `url`      | The page to open. `https` only                            |
| `origin`   | Taken from `url`. The only origin the frame may ever have |
| `surfaces` | Where it can open: any of `channel`, `call` and `dm`      |

- `origin` MUST differ from every origin of the site. It SHOULD be on a different domain altogether, because subdomains can share cookies.
- The host MUST only have letters, digits, hyphens and dots. Browsers also accept `*` and `;` there, which mean something else in the policy below.
- When the creator changes the origin, everyone gets the first-time screen again, and nobody shares their profile or friends with it anymore.
- `http://localhost` and `http://127.0.0.1` are fine in a [sandbox](/bots/sandboxes) of a bot, and on a site that runs on a developer's own computer. The site only opens a sandbox's dashboard for the people who make or test the bot.

**In a server**, someone who may manage channels adds a dashboard channel and picks an installed bot. Roles decide who sees that channel, as with any other. If the bot is removed, the channel says so and opens nothing. Bots don't see these channels: there is nothing to read or write in them.

Apps that don't know this kind of channel MUST NOT get it, in lists or live. The site only includes it for an app that asks for it.

## Opening it

Nothing loads until the person asks for it. The first time, the app shows a screen of its own:

- the bot's name and picture, the dashboard's name, and its domain
- that this site is run by the bot's creator, who will see the person's IP address as any website does
- that it can recognise them when they come back, and doesn't learn who they are

After the first time, the screen is shorter, with the name, the domain and the button. Only after **Open** does the frame load. Seeing a dashboard channel, joining a call or getting a message MUST NOT load anything from the creator's site.

```mermaid
sequenceDiagram
    participant P as Person
    participant S as App
    participant W as Wrapper
    participant A as Site
    participant D as Dashboard
    participant B as Its server
    P->>S: Open
    S->>A: Asks to open it
    A-->>S: Ticket
    S->>W: Loads it, with the ticket
    W->>A: Trades the ticket
    A-->>W: What to load, and a grant
    W->>D: Loads the frame
    D->>W: hello, with a nonce
    W->>A: Asks for a statement
    A-->>W: Signed, for this dashboard only
    W->>D: init, with a private channel
    D->>B: The statement
    B->>B: Checks signature, audience, nonce
    B-->>D: Its own session
```

The wrapper is a page of the site, described below. It works the same in the app and in a browser's tab:

1. The app asks the site to open the dashboard, and names the origin that the person was shown. If that isn't the origin anymore, the site refuses.
2. It gets a **ticket** for this person, this bot and this place, and opens the wrapper with the ticket in the part of the address after `#`, which isn't sent to servers.
3. The wrapper removes the ticket from the address and trades it for a **grant**, which is only good for statements to this one dashboard and for the person's answers about their profile and friends. It keeps the grant in memory.

A ticket works once and within a minute. The site only stores hashes of tickets and grants. Neither is a session of the site, and both end when the person signs out. For every statement, the site MUST check again that the person can still see the place, that the bot is still there, and that the origin is still the registered one.

## The frame

The app never frames the dashboard directly. It frames a small page of the site, the **wrapper**, and the wrapper frames the dashboard. The wrapper has a policy for this one dashboard:

```text
Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self';
  img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none';
  frame-src https://dash.example; frame-ancestors 'self'
```

The site makes this policy from the registered origin. It MUST NOT take the origin, or any other part of the policy, from the address of the wrapper.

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

Above the frame, drawn by the wrapper and never covered by the dashboard, are the bot's name and picture, the full domain, and buttons to reload, to see what the dashboard gets, and to close. A domain with letters outside `a` to `z` is always shown in its `xn--` form. The frame can't fill the screen, so this bar is always there.

### Desktop and phone apps

Slyng's apps are built with Tauri. The page in them can call native commands, and one of those returns the session. A dashboard that reached them could take over the account. So these apps MUST NOT frame a dashboard, or the wrapper, in their own page. They show the wrapper in a **web view of its own**: a separate window on a computer, and a sheet over the whole app on a phone. It loads the same address with the same ticket as a browser would, so it has no session either.

That web view:

- MUST NOT be able to use any native command, or anything else that the app adds to its own page. Slyng's desktop app grants its commands to the main window only, and refuses every other window a second time in the command handler. Its phone apps use a plain web view with no message handlers.
- MUST keep its cookies and storage apart from the app's. In Slyng they are also gone when it closes, and on Android it runs in a process of its own.
- MUST stay at the wrapper. It opens no windows and saves no files, and it gets no camera, microphone or location.
- MUST show the domain in something that the app draws: the title of the window, or the bar of the sheet next to **Close**.
- closes when the person signs out or switches to another site, and when the dashboard asks for it.

A link that the person agreed to open goes to the system's browser. If the web view can't be made, the app opens the wrapper in the system's browser instead. Slyng also does that on Android 8 and older, where the cookies can't be kept apart, and the person can always choose it themselves.

The app adds two things to the address, before the `#`. They only change how the wrapper looks and closes:

| Name   | Values              | Meaning                                                                                         |
| ------ | ------------------- | ----------------------------------------------------------------------------------------------- |
| `in`   | `window` or `sheet` | What it is shown in. In a sheet the wrapper leaves out its **Close** button, as the app has one |
| `mode` | `dark` or `light`   | How the app looks. It doesn't change while the dashboard is open                                |

With `in`, the wrapper goes to `/dashboards/closed` when it is done. Nothing is there: the app catches it on the way and closes the web view. In a sheet, it also goes to a link itself instead of opening a tab, and the app catches that as well.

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

| From      | `type`            | Members                                            | Meaning                                             |
| --------- | ----------------- | -------------------------------------------------- | --------------------------------------------------- |
| App       | `init`            | `version`, `site`, `statement`, `theme`, `context` | Everything it needs to start                        |
| App       | `theme`           | `mode`, `colors`, `font_scale`, `reduced_motion`   | The person changed how the app looks                |
| App       | `context`         | `surface`, `language`, `visible`                   | Something about where it is shown changed           |
| App       | `resize`          | `width`, `height`                                  | The space there is now                              |
| App       | `closing`         | `reason`                                           | It is about to go. There is up to a second to save  |
| Dashboard | `resize`          | `height`                                           | How tall it would like to be. The app may ignore it |
| Dashboard | `link.open`       | `id`, `url`                                        | Open a link outside                                 |
| Dashboard | `profile.request` | `id`, `nonce`                                      | Ask who the person is                               |
| Dashboard | `friends.request` | `id`, `nonce`                                      | Ask who the person's friends are                    |
| Dashboard | `statement.new`   | `id`, `nonce`                                      | Get a new statement                                 |
| Dashboard | `close`           |                                                    | Close the dashboard                                 |
| Both      | `result`          | `id`, and `value` or `error`                       | The answer to a request                             |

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
- `link.open` takes `https` addresses only. The app shows the whole address and asks before it opens it in a new tab, or from the desktop and phone apps in the system's browser.
- **There is no message that reads or does something on the site.** The bot does that over its own API, with its own roles.

## Who opened it

The statement is signed by the site, with an Ed25519 key that the site made for itself and publishes at `/.well-known/did.json`:

```json
{
	"type": "slyng.dashboard-launch/0.1",
	"site": "https://chat.example",
	"site_key": "z6Mk…",
	"audience": "https://dash.example",
	"bot": "did:syr:z6Mk…",
	"private_id": "pid_…",
	"surface": "channel",
	"server_id": "…",
	"channel_id": "…",
	"nonce": "ZGFzaGJvYXJkLW5vbmNl",
	"issued_at": "2027-02-10T12:00:00Z",
	"expires_at": "2027-02-10T12:05:00Z",
	"signature": "z…"
}
```

`private_id` is the same each time this person opens something of this bot, and different for every other bot. It is all a dashboard learns about the person without asking.

`server_id` and `channel_id` say where it was opened, so that the bot knows which of its servers this is about. To look up the person's roles there, it also needs their profile, since the bot API doesn't know private IDs. In a tab they name the place it was opened from. In a direct message the site leaves both out: the bot could look up who is in that conversation, before the person agreed to say who they are.

It MUST stay the same when the person or the bot gets a [newer ID](/specs/post-quantum). Slyng makes it from the oldest ID of both, with a secret of the site. `bot` is the ID the bot has now.

If the person agreed to share their profile with this bot, the statement also has `profile`, with `did`, `username`, `display_name` and `avatar`. The last three are left out if the site doesn't have them.

If they also agreed to share their friends, it has `friends`, a list of IDs:

```json
{
	"profile": { "did": "did:syr:zQm…", "username": "teo" },
	"friends": ["did:syr:zQmA…", "did:syr:zQmB…"]
}
```

Those friends agreed to nothing here. So the site MUST only list someone who

- is a friend now. Requests without an answer don't count, and neither does anyone who blocked the person or was blocked by them.
- is in the server where the dashboard was opened.
- shares their own profile with this bot, at the origin that it has now.

The list has the IDs that people have now, sorted, and at most 200 of them, so that the message stays under 16 KB. The site doesn't say when it left someone out. The list is empty if nobody is left. `friends` is missing if the person didn't agree, and always in direct messages. It never comes without `profile`.

Software that checks statements refuses members it doesn't know. The libraries for bots know `friends` from 1.4.2 on, and older ones refuse a statement with it. A site MUST NOT add it before the person agreed, which only happens after the dashboard asked for it.

The dashboard's **server** MUST check, before it trusts any of it:

1. The signature, with a key listed under `authentication` at `/.well-known/did.json` of a site where the bot is registered
2. `audience` is its own origin, and `bot` is its own bot
3. `nonce` is one it made for this browser and hasn't seen used
4. The time is between `issued_at` and `expires_at`, which are at most 5 minutes apart

Then it makes a session of its own. Many browsers block cookies in a frame from another site, so it needs a cookie with `Partitioned; Secure; SameSite=None`, or a token that it keeps in memory.

The statement is a snapshot. Before a dashboard does something that needs a role, its server MUST ask the site again over the bot API, since the person could have lost that role a minute ago.

A dashboard MUST NOT get, and MUST NOT ask for, a session of the site, a password, or a recovery code. If you see one doing that, report the bot.

## Asking who it is

1. The dashboard sends `profile.request`, with a new `nonce` from its server for the statement it hopes to get.
2. The app asks the person, **outside** the frame, and names the bot and what it would get. The buttons do nothing for the first half second, so that a click meant for the dashboard can't hit them.
3. If they agree, the answer is a new statement with `profile`. If not, it's the error `refused`. If they had agreed before, they aren't asked again.

The person can take this back in their settings, and next to the domain while it is open. It also ends when the bot is deleted. Later statements then have no `profile`, though the creator may have kept what they got.

### And who their friends are

`friends.request` works the same way, with a question of its own. The question MUST say that agreeing also shares the profile, since a list of friends says a lot about whose it is, and that some friends may be missing.

- If they agree, the answer is a new statement with `profile` and `friends`. If they had agreed before, they aren't asked again, and the list is a new one.
- After a no, the error is `refused`, and for the next hour `too_soon`. A no to the friends isn't a no to the profile. A no to the profile counts for both, because asking for friends includes it.
- In direct messages, the error is `not_in_server`, and the person isn't asked.
- They can take back only this, in the same two places, and go on sharing their profile. When they stop sharing the profile, this ends too, and agreeing to share the profile again doesn't bring it back.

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
|                       | For a link: less than ten seconds ago                            |
| `not_in_server`       | It asked for friends in direct messages                          |
| `invalid_link`        | The address isn't `https`                                        |
| `too_many_requests`   | Too many statements at once                                      |

If the ticket was used, the person signed out, or the bot is gone, the wrapper says so and removes the frame.

## Security

- **A dashboard that turns bad** knows the private ID, the IP address, and what the person approved or typed into it. It can't read the app's page, act as the person, or leave its frame.
- **A page that pretends to be the app.** A dashboard can draw a fake sign-in form. The bar with the domain helps, and people who look closely will notice. It won't stop everyone.
- **Friends who didn't agree.** If someone shares their friends, the bot learns who is friends with whom among people who already told it who they are. It learns nothing about anyone else, and not how many were left out.
- **A stolen statement** works for one dashboard, for minutes, and only for someone who also has the nonce's browser session.
- **A dashboard in the desktop and phone apps** is in a web view that can't call the app. If it broke out of its frame, it would find the wrapper, which has no session, and no command that answers.
- **A dishonest site** can state anything about its own people. A dashboard MUST keep people from different sites apart, and never treat a `private_id` as valid across sites.

## Open questions

- Will games need sound, full screen or the microphone enough to be worth the risk?

## Changes

- **0.1**: first version. Slyng 1.4.2 added `friends.request`, `friends` and `not_in_server`.
