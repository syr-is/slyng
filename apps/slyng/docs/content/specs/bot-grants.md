---
title: Bot grants
description: How a bot asks to know who you are or to act for you, what the permission screen must show, and what no bot can ever get.
status: available
since: '1.4'
order: 3
spec: '0.1'
---

A bot acts as itself, with the roles a server gives it. With a grant, it can also act **for a person**: post for them, moderate with their permissions, or know which profile is theirs. The person decides, and can stop it at any time.

[Act for people](/bots/acting-for-people) shows how to use this with `@slyng/bot`.

::: draft
What is described here works **on one site**, the one where the bot and the person both have their accounts. These parts are still drafts: the `root` identity, asking at a person's home or for an account from another home, passing a grant on to further keys, and letting other sites check a grant. They build on [key trees](/specs/key-trees), [key status](/specs/key-status) and [credentials](/specs/credentials).
:::

## Four ways to know someone

| Identity  | What the bot learns                                  | Signed by                             | Good for                                                  |
| --------- | ---------------------------------------------------- | ------------------------------------- | --------------------------------------------------------- |
| `private` | An ID that is only the same for this bot             | The site                              | Remembering someone's settings                            |
| `server`  | Their profile and roles in one server                | The site                              | Managing the bot in that server                           |
| `site`    | Their DID, and what they do on this site             | The key their identity gave this site | A moderation network or an economy across a site          |
| `root`    | Draft. Their DID, with a statement from the root key | The root key, each time               | Proofs that hold anywhere, such as a professional profile |

- Opening a bot's [dashboard](/specs/dashboards) only gives it the `private` identity. Everything else needs approval.
- A bot MAY ask for any of the first three. It MUST say why, and SHOULD ask for the least that works.
- The private ID is `HMAC-SHA-256(site secret, bot DID + "\n" + person's DID)`, written as `pid_` and base64url. Two bots can't find out from it that they know the same person.
- For `private` and `server` without abilities, the bot gets a statement signed by the site's key: `{ "type": "syr.identity/0.1", "site", "site_key", "bot", "request", "identity", "person", "server", "issued_at" }`. `person` is the private ID, or the DID with `site`. `server` is only there with that identity, and has `id`, `username`, `display_name`, `avatar_url`, `nickname` and `roles`.

## A key for the bot itself

A bot needs a key of its own to ask for grants and to sign what it does as itself. Its root key can't be counted on for this. Slyng throws it away when it makes the bot, and other software may do the same or keep it. So software MUST NOT expect a signature from a bot's root key, and every site registers the bot's key in the same way:

1. The bot's creator makes a key pair, in the browser on the site's page for developers (`/developers` in Slyng) or with `@slyng/bot`. The private half MUST NOT be sent to the site.
2. The public half is registered with the bot token, together with a proof: `{ "type": "syr.key-proof/0.1", "bot", "site", "key", "challenge", "signature" }`, signed by the new key. `challenge` is a text that the site made for this. It lasts 10 minutes and is accepted once.
3. The site records it as the first grant in the **bot's own key tree**. `did` and `holder` are the bot, `host` and `sites` are only this site, and `issuer` is a key from the site's own DID document.

- Bots that exist before this do this once. Until then they work as before, with their roles, but can't ask for grants. What they do isn't signed.
- The bot token is only enough for the first key. To replace it, the creator signs in to the site. The old key is then `ended`, or `compromised` from a date that the creator gives if it was stolen. See [key status](/specs/key-status#ending-a-key). The creator gets a message each time a key is registered.
- This is the only grant that a root key doesn't sign. The site MUST only make it for a bot account that it hosts. A verifier MUST only accept it for actions on this same site, with `holder.id` equal to `did`, and gives `verified_up_to` with this site as the result.
- On another site, a bot is another account with another key. So is a [sandbox](/bots/sandboxes) of a bot on the same site: a grant for one is worth nothing for the other, and a person's private ID differs between them. A sandbox can only ask the people who make or test it.

## Asking

The bot makes a new key pair for this person, and signs a request with its [own key](#a-key-for-the-bot-itself). It sends the request to the site, and gets back the address of the page where the person answers. The bot passes that on as a link or a button.

```json
{
	"type": "syr.grant-request/0.1",
	"bot": "did:syr:z6Mk…",
	"key": "z6Mk…",
	"site": "https://chat.example",
	"person": "pid_…",
	"identity": "site",
	"abilities": [
		{ "id": "messages.send", "why": "To post your scores", "required": true },
		{ "id": "servers.read", "why": "To suggest where to post", "required": false }
	],
	"depth": 0,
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
    participant S as Site
    participant P as Person
    B->>S: Signed request
    S->>P: Permission screen
    P->>S: Allows some, for 30 days
    Note over S: Signs the grant with the person's key for this site
    S-->>B: The grant
    Note over B,S: From now on the bot signs each action itself
```

- A request lasts at most 10 minutes and works once.
- `person` is who the bot is asking: their private ID, or their DID if the bot knows it. The site MUST refuse the request if somebody else is signed in. Otherwise a stranger could pass their own request on, and get your grant into their account at the bot.
- `key` MUST be new. The site MUST refuse one that is already in a grant.
- A grant contains the person's DID, so a request with `abilities` MUST have the `site` identity. For the others `abilities` is empty, and the bot gets a statement or a proof instead of a grant.
- Each `id` MUST be one from the [table](#abilities), written the same way. Other patterns, such as `*`, are refused.
- `depth` is how many levels of keys the bot wants to add below its own. Sites use `0` for now, so a bot can't pass a grant on.
- `return_to` MUST be on an origin that the bot's creator registered at the site.
- The answer goes to the bot over its own authenticated connection. The browser only carries `state` back, never the grant.
- The site MUST make the grant from what the person chose, not from what the bot asked for.

- If the bot misses the answer, it can ask the site for it for up to an hour.

### Asking somewhere else

- **On another site**, the bot starts over with a new key. The grant from the first site isn't valid there.
- **Directly at a person's home** is a draft. A bot's website can use [sign-in between sites](/specs/platform-sign-in), as any website can today. It gets a key for its own origin, which is good for proofs and not for acting on a site.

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
- Nothing is approved by closing the screen, and it can't be shown inside a frame. The buttons do nothing for the first half second after the screen appears or gets the focus back.
- After a refusal, the same bot can't ask the same person again for an hour.

## Abilities

A bot may ask for anything a person can do through the app, apart from the list below this table.

| Ability             | Lets the bot                                                           | Sensitive |
| ------------------- | ---------------------------------------------------------------------- | --------- |
| `servers.read`      | See which servers they are in, where the bot is too                    |           |
| `messages.send`     | Send messages in servers as them, and edit and delete the ones it sent |           |
| `reactions.*`       | Add and remove their reactions, vote in polls, in servers              |           |
| `threads.manage`    | Open and archive threads as them                                       |           |
| `messages.read`     | Read channels they can read                                            | Yes       |
| `dms.read`          | Read their direct messages that aren't encrypted                       | Yes       |
| `dms.send`          | Write direct messages as them                                          | Yes       |
| `messages.moderate` | Remove other people's messages and pin                                 | Yes       |
| `members.moderate`  | Time out, kick and ban                                                 | Yes       |
| `servers.manage`    | Change channels, roles and settings                                    | Yes       |

Joining calls as someone else isn't offered. Neither are profiles, friend requests, posts and stories, because the bot API has no requests for them. `messages.send` and `dms.send` only cover text, files and replies. Embeds, buttons and menus are for the bot itself.

Reading messages also shows the bot what other people wrote, who never agreed to it. So:

- In a server, `messages.read` only works in channels where the bot itself may read. The server's admins decide that.
- In direct messages, the other person sees that a bot can read along, before they write.

### Never, whatever anyone clicks

- Passwords, recovery codes, second factors, private keys, sessions
- Granting, extending or approving anything, for itself or for another bot. In the draft for a `depth` above 0, a key it may [pass on](/specs/key-trees#a-key-can-only-pass-on-what-it-has) is the only exception
- Anything that would outlast the grant, such as giving a role to a bot, adding a bot, or making a webhook
- Issuing credentials in someone's name (`credentials.issue`), or publishing their key tree (`tree.publish`)
- Signing with the root key without asking each time
- Exporting, moving or deleting the account
- [Encrypted conversations](/specs/encrypted-messages), and joining a call without being seen

## What it can really do

At every action the site takes the smallest of:

1. what the grant covers
2. what the person may do **at that moment**, with their current roles
3. what the server allows

If someone loses a role, the bot loses what came with it, without anybody touching the grant. A person's owner status counts like any other permission.

Servers get a setting, "Bots may act for members": only bots that are installed here (the default), or none. Whoever runs the site can also turn it off completely.

## Signing with the root key

::: draft
None of this section is built yet.
:::

A proof with the `root` identity is approved one at a time:

- The home of the root key shows what will be signed, for whom and until when, in words. The bot's text is shown as a quote.
- The person confirms with their password, or on their device with Syner.
- The result is a [credential or presentation](/specs/credentials), which are drafts too, and never a signature over text or bytes that the bot chose.

There's no "always allow" for this.

## Living with it

- **Settings → Connections** lists every bot with a grant: what it may do, where, until when, and when it last used it.
- The bot is told when a grant is about to end, 3 days before, and can ask again. It isn't extended by itself.
- Removing a bot from a server ends the grants that only cover that server. Deleting a bot ends all of its grants.
- A bot that moves to another machine takes its grants along or asks again. A key of its own for each machine, below the grant, needs a `depth` above 0, which is a draft.

## Moving to a new ID

A grant names the person and the bot by their DIDs. When either of them gets a [new ID](/specs/post-quantum), the grant ends. The bot is told `grant_revoked` and may ask again.

## Errors

| Code                 | gRPC status         | When                                                              |
| -------------------- | ------------------- | ----------------------------------------------------------------- |
| `grant_revoked`      | `PERMISSION_DENIED` | It was revoked, or one above it was                               |
| `grant_expired`      | `PERMISSION_DENIED` | It ran out                                                        |
| `grant_not_found`    | `UNAUTHENTICATED`   | This site doesn't know it                                         |
| `grant_wrong_site`   | `PERMISSION_DENIED` | It is for another site                                            |
| `ability_missing`    | `PERMISSION_DENIED` | It doesn't cover this                                             |
| `person_not_allowed` | `PERMISSION_DENIED` | The person can't do this either                                   |
| `server_not_allowed` | `PERMISSION_DENIED` | The server doesn't let bots act for members                       |
| `status_unknown`     | `UNAVAILABLE`       | A host above didn't answer. Try again later                       |
| `request_refused`    | `PERMISSION_DENIED` | The person said no                                                |
| `action_invalid`     | `INVALID_ARGUMENT`  | The signed action is wrong or too old, or doesn't fit the request |
| `action_repeated`    | `ALREADY_EXISTS`    | The same action was used before. Sign it again                    |

Over gRPC, the metadata `slyng-error` of the error has the code, and `slyng-error-reason` sometimes has more about it, such as `not_sent_by_this_bot`. Over HTTP they are `code` and `reason` in the body.

A bot MUST stop using a grant after `grant_revoked` or `grant_expired`, and MUST delete what it only had because of that grant if the person asks for it.

## Open questions

- Should new bots get a root key that their creator keeps, so that their signatures can be checked without trusting the site?
- Should `messages.read` tell a channel's members that someone's bot reads along, as in direct messages?
- Are 30 days right as the first choice for a bot that people use every day?
- How should the creator of a bot prove who they are: a domain, a credential, or both?

## Changes

- **0.1**, January 2027: built in Slyng 1.4 for one site. The abilities `profile.read`, `profile.write`, `friends.manage` and `posts.write` were taken out. The proof for a new key and the statement about a person got their formats.
- **0.1**: first version.
