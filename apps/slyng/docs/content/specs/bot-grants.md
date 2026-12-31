---
title: Bot grants
description: How a bot asks to know who you are or to act for you, what the permission screen must show, and what no bot can ever get.
status: planned
since: '1.4'
order: 3
spec: '0.1'
---

Today a bot acts as itself, with the roles a server gives it. With a grant, it can also act **for a person**: post for them, moderate with their permissions, or know which profile is theirs. The person decides, and can stop it at any time.

## Four ways to know someone

| Identity  | What the bot learns                            | Signed by                             | Good for                                                  |
| --------- | ---------------------------------------------- | ------------------------------------- | --------------------------------------------------------- |
| `private` | An ID that is only the same for this bot       | The site                              | Remembering someone's settings                            |
| `server`  | Their profile and roles in one server          | The site                              | Managing the bot in that server                           |
| `site`    | Their DID, and what they do on this Slyng site | The key their identity gave this site | A moderation network or an economy across a site          |
| `root`    | Their DID, with a statement from the root key  | The root key, each time               | Proofs that hold anywhere, such as a professional profile |

- Opening a bot's [dashboard](/specs/dashboards) only gives it the `private` identity. Everything else needs approval.
- A bot MAY ask for any of them. It MUST say why, and SHOULD ask for the least that works.
- The private ID is `HMAC-SHA-256(site secret, bot DID + "\n" + person's DID)`, written as `pid_` and base64url. Two bots can't find out from it that they know the same person.

## Asking

The bot makes a key pair, and signs a request with its **own** identity:

```json
{
	"type": "slyng.grant-request/0.1",
	"bot": "did:syr:z6Mk…",
	"key": "z6Mk…",
	"site": "https://chat.example",
	"identity": "site",
	"abilities": [
		{ "id": "messages.send", "why": "To post your scores", "required": true },
		{ "id": "servers.read", "why": "To suggest where to post", "required": false }
	],
	"suggested_days": 30,
	"return_to": "https://bot.example/done",
	"state": "…",
	"issued_at": "2027-02-01T00:00:00Z",
	"expires_at": "2027-02-01T00:10:00Z",
	"nonce": "…",
	"signature": "z…"
}
```

```mermaid
sequenceDiagram
    participant B as Bot
    participant S as Slyng site
    participant P as Person
    participant H as Their home
    B->>S: Signed request
    S->>P: Permission screen
    P->>S: Allows some, for 30 days
    S->>H: Sign this grant with the key for this site
    H-->>S: Signature
    S-->>B: The grant
    Note over B,S: From now on the bot signs each action itself
```

- A request lasts at most 10 minutes and works once.
- `return_to` MUST be on an origin that the bot's creator registered in `/developers`.
- The answer goes to the bot over its own authenticated connection. The browser only carries `state` back, never the grant.
- The site MUST make the grant from what the person chose, not from what the bot asked for.

### Asking somewhere else

- **On another Slyng site**, the bot starts over with a new key. The grant from the first site isn't valid there.
- **Directly at a syr**, a bot's website can use [sign-in between sites](/specs/platform-sign-in), as any website can today. It gets a key for its own origin, which is good for proofs and not for acting on a Slyng site.

## The permission screen

The site draws it, never the bot. It MUST show:

- the bot's name and picture, who made it, and whether that is known for certain
- which identity it gets, and in plain words what that tells the bot
- each ability as a switch of its own, with the bot's reason marked as the bot's words
- the servers it covers
- how long: one day, 30 days, 90 days or until revoked, with 30 days chosen at first, whatever the bot suggests
- where to end it later

It MUST also follow these rules:

- Abilities marked as sensitive below start switched off, each with its own warning.
- Refusing something optional MUST NOT stop the rest. Refusing something required ends the request, and the bot learns only that it was refused.
- "Until revoked" says that it won't end by itself.
- Nothing is approved by closing the screen, and it can't be shown inside a frame.
- After a refusal, the same bot can't ask the same person again for an hour.

## Abilities

A bot may ask for anything a person can do through the app, apart from the list below this table.

| Ability             | Lets the bot                                        | Sensitive |
| ------------------- | --------------------------------------------------- | --------- |
| `profile.read`      | See their profile and status                        |           |
| `servers.read`      | See which servers they are in, where the bot is too |           |
| `messages.send`     | Send, edit and delete their messages in servers     |           |
| `reactions.*`       | Add and remove their reactions, vote in polls       |           |
| `threads.manage`    | Open and archive threads as them                    |           |
| `messages.read`     | Read channels they can read                         | Yes       |
| `dms.read`          | Read their direct messages that aren't encrypted    | Yes       |
| `dms.send`          | Write direct messages as them                       | Yes       |
| `friends.manage`    | Send and answer friend requests                     | Yes       |
| `calls.join`        | Join calls as them                                  | Yes       |
| `messages.moderate` | Remove other people's messages and pin              | Yes       |
| `members.moderate`  | Time out, kick and ban                              | Yes       |
| `servers.manage`    | Change channels, roles and settings                 | Yes       |
| `profile.write`     | Change their profile                                | Yes       |
| `posts.write`       | Publish posts and stories                           | Yes       |

Reading messages also shows the bot what other people wrote, who never agreed to it. So:

- In a server, `messages.read` only works in channels where the bot itself may read. The server's admins decide that.
- In direct messages, the other person sees that a bot can read along, before they write.

### Never, whatever anyone clicks

- Passwords, recovery codes, second factors, private keys, sessions
- Granting, extending or approving anything, for itself or for another bot
- Signing with the root key without asking each time
- Exporting, moving or deleting the account
- [Encrypted conversations](/specs/encrypted-messages), and joining a call without being seen

## What it can really do

At every action the site takes the smallest of:

1. what the grant covers
2. what the person may do **at that moment**, with their current roles
3. what the server allows

If someone loses a role, the bot loses what came with it, without anybody touching the grant. A person's owner status counts like any other permission.

Servers get a setting, "Bots may act for members": only bots that are installed here (the default), or none. A site that runs Slyng can also turn it off completely.

## Signing with the root key

A proof with the `root` identity is approved one at a time:

- The home of the root key shows what will be signed, for whom and until when, in words. The bot's text is shown as a quote.
- The person confirms with their password, or on their device with Syner.
- The result is a [credential or presentation](/specs/credentials), never a signature over text or bytes that the bot chose.

There's no "always allow" for this.

## Living with it

- **Settings → Connections** lists every bot with a grant: what it may do, where, until when, and when it last used it.
- The bot is told when a grant is about to end, 3 days before, and can ask again. It isn't extended by itself.
- Removing a bot from a server ends the grants that only cover that server. Deleting a bot ends all of its grants.
- A bot that moves to another machine can give the new one a key of its own below its grant if `depth` allows it, or ask again.

## Errors

| Code                 | gRPC status         | When                                        |
| -------------------- | ------------------- | ------------------------------------------- |
| `grant_revoked`      | `PERMISSION_DENIED` | It was revoked, or one above it was         |
| `grant_expired`      | `PERMISSION_DENIED` | It ran out                                  |
| `grant_not_found`    | `UNAUTHENTICATED`   | This site doesn't know it                   |
| `grant_wrong_site`   | `PERMISSION_DENIED` | It is for another site                      |
| `ability_missing`    | `PERMISSION_DENIED` | It doesn't cover this                       |
| `person_not_allowed` | `PERMISSION_DENIED` | The person can't do this either             |
| `server_not_allowed` | `PERMISSION_DENIED` | The server doesn't let bots act for members |
| `status_unknown`     | `UNAVAILABLE`       | A host above didn't answer. Try again later |
| `request_refused`    | `PERMISSION_DENIED` | The person said no                          |

A bot MUST stop using a grant after `grant_revoked` or `grant_expired`, and MUST delete what it only had because of that grant if the person asks for it.

## Open questions

- Should `messages.read` tell a channel's members that someone's bot reads along, as in direct messages?
- Are 30 days right as the first choice for a bot that people use every day?
- How should the creator of a bot prove who they are: a domain, a credential, or both?

## Changes

- **0.1**: first version.
