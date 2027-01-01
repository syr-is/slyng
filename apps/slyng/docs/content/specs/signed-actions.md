---
title: Signed actions
description: How messages and other actions are signed, how sites check them, and what "Who signed this" shows in the app.
status: available
since: '1.4'
order: 4
spec: '0.1'
---

Every message, pin or ban gets a signature by the key that did it. Anyone who can see it can then see which key it was, who approved that key, and which site it happened on. That holds for people, and for bots that act for someone.

People sign sending, editing and deleting messages, polls, pins and moderation. Their reactions and votes aren't signed. Everything a bot does for someone is.

[Key trees](/specs/key-trees) and [key status](/specs/key-status) have the rules for the keys behind it, and [bot grants](/specs/bot-grants) those for bots.

::: draft
This works within one site. Checking a key across several sites isn't built.
:::

## An action

```json
{
	"type": "syr.action/0.1",
	"did": "did:syr:z6Mk…",
	"key": "z6Mk…",
	"grant": "sha256-…",
	"site": "https://chat.example",
	"action": "messages.send",
	"target": { "server": "server:books", "channel": "channel:general" },
	"body_hash": "sha256-…",
	"issued_at": "2027-02-10T12:00:00Z",
	"nonce": "YWN0aW9uLW5vbmNlLTAx",
	"signature": "z…"
}
```

| Member         | Meaning                                                           |
| -------------- | ----------------------------------------------------------------- |
| `did`          | The person it is done for. For a bot acting as itself, the bot    |
| `key`, `grant` | Which key signs, and the [grant](/specs/key-trees) that allows it |
| `site`         | The only site that may accept it                                  |
| `action`       | The ability it uses                                               |
| `target`       | IDs of what it is about: `server`, `channel`, `message`, `member` |
| `body_hash`    | Hash of the body in canonical form, or `null` if there is none    |

The signature covers a hash and not the content. So a message can be deleted while the record of who sent it stays correct, and a proof can be passed on without showing the text.

### What the body is

| Action              | Body                                                                                                                                                                                          |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `messages.send`     | `kind` (`send`), `content`, `attachments`, `embeds`, `components` in the form they were sent, and `reply_to` as a list. What is missing is an empty text or list                              |
| Poll                | The same, with what was asked for under `poll`                                                                                                                                                |
| Editing a message   | The same, with `kind` set to `edit` and `edits` set to the ID of the action before it, or `null` if that wasn't signed                                                                        |
| Deleting your own   | `kind` (`delete`)                                                                                                                                                                             |
| Encrypted message   | `kind`, `encrypted` as it was sent, and `edits` for an edit. The site can't read the text, and neither can someone who checks the signature                                                   |
| `messages.moderate` | `kind`: `delete`, `restore`, `delete_forever`, `pin` or `unpin`. For deleting many messages of one member, it is `purge` and has the same members as the next row                             |
| `members.moderate`  | `kind`, which is `kick`, `ban`, `unban`, `timeout`, `end_timeout`, `mute`, `unmute`, `deafen` or `undeafen`, with `reason`, `seconds` and `delete_seconds`. Those that don't apply are `null` |
| Everything else     | `kind`, and the fields of the [bot API](/reference/bot-api) request that aren't in `target`, such as `name`. Only bots sign these                                                             |

- In direct messages and groups the action is `dms.send`, and the `target` has no `server`.
- If an ability covers several things, such as adding and removing a reaction, the body MUST have a `kind` that says which one it is, and `body_hash` MUST NOT be `null`.
- Fields keep their names from [`bot.proto`](/bot.proto). Two differ: the `kind` of a reaction is signed as `type`, and `limit` is signed as text. In those bodies, fields that weren't sent are left out. `@slyng/key-trees` has the full list under `CALLS`.
- Every body has a `salt` with at least 16 random characters. Without it, anyone could find out a short text by trying hashes. The salt is stored with the content, shown only to people who may read it, and deleted with it. An edit deletes the salt of the text before it as well.

## What a site does

For each action, a site MUST:

1. check it as [described for verification](/specs/key-status#checking-a-signature), with the current time
2. refuse a `nonce` it has seen from this key in the last 15 minutes
3. check that the body fits `body_hash`, that the request does what `action`, `target` and `kind` say, and that the channel or message really is in that server
4. check what the person and the server allow [at that moment](/specs/bot-grants#what-it-can-really-do)
5. write a receipt, and store action, receipt and the change itself together, so that there is never one without the other

Deleting many messages at once is the exception: the action is stored right before.

If one fails, nothing happens and the caller gets an error. A bot whose grant was revoked a second ago gets `grant_revoked`, even though its signature is fine.

## Who signs for a person

People don't approve each message. Their app does it for them:

- When someone signs in, the app makes a key in the browser or phone that can't be exported. The site's key gives it a grant for all abilities, until they sign out. Someone who was signed in already gets one without noticing.
- Every action from that device is signed with it.
- Sign out, and the grant ends. **Settings**, then **Security**, shows them all. Ending one signs that device out.
- If the account gets a new ID, its grants end and the app makes a new key.

If a request has no signature, the site signs with the key that it has for this person. That happens with apps that don't know about signatures, and where the app can't keep a key. It is shown as "Signed by chat.example for Ines", since it proves less. For someone whose account is on another site, there is no such key, and then the message isn't signed.

A signature that is there but wrong MUST be refused, and the site MUST NOT sign in its place. The app may send the request again without one, so that a broken key never keeps anyone from writing.

When someone deletes their account, their actions, receipts and grants are deleted too. Messages that stay are then shown as "Not signed".

Messages from before 1.4 have no signature that others can check, except [encrypted direct messages](/specs/encrypted-messages), which the devices of both people check. The rest are shown as "Not signed", without any alarm.

## Bots are always recognisable

The **site** decides whether something was automated, by who holds the key. A bot can't leave it out or fake it. Every key below a bot's key counts as that bot, whatever `holder` in its grant says.

- A message that a bot sent for someone has that person as its `sender_id` and the bot's DID as `via_bot`. Without `via_bot`, the person or bot in `sender_id` sent it themselves.
- Events that a bot caused for someone have `via_bot` too, next to the event itself. The event for a deleted message leaves it out, as it doesn't say who deleted it either.
- `action_id` on a message is the ID of the signed action behind it. Messages without one aren't signed.
- Apps MUST show it next to the name, such as "Ines, through Scorekeeper", and not only behind a menu.
- The audit log has the person, the bot and the key.

## "Who signed this"

Every message has a button for it, beside those for answering and deleting, and so do entries in the audit log. It shows the branch from the top:

| Key                  | Held by           | Hosted at    | Status                           |
| -------------------- | ----------------- | ------------ | -------------------------------- |
| Root key             | Ines              | home.example | Verified                         |
| Key for chat.example | chat.example      | home.example | Verified                         |
| Scorekeeper's key    | Scorekeeper (bot) | chat.example | Ended on 12 February, after this |

- On top is one sentence with the result, such as "Signed by Scorekeeper for Ines, and allowed to at that time".
- Details are folded away: the full keys, the grant, times, and **Copy proof**.
- If someone may end one of the keys, the button for it is right there.

**Copy proof** gives the action, receipt, grants, revocations and rotation chain as one JSON object. It has the members of `evidence` in the [test vectors](/vectors/key-trees.json), with `genesis` and `rotations` of the person, so it can be checked without Slyng's software. Whoever checks it MUST [get the revocations, rotations and site keys from the hosts](/specs/key-status#security), and not from the copy. Slyng doesn't serve revocations to others yet, so that part is a draft.

## Over the API

- What is sent is `{ "action": …, "salt": "…" }` in canonical form. The salt isn't part of the action, because the action can be shown to people who may not read the content. `salt` is `null` if `body_hash` is.
- For a message, `GET /api/channels/{channel}/messages/{message}/signature` gives what the app shows, and for the audit log it is `GET /api/servers/{server}/audit-log/{entry}/signature`. `signature` is `null` if there is none.
- **gRPC**: calls that act for someone carry this in the metadata `slyng-action-bin`. The normal request is unchanged.
- **HTTP**: the same in the header `Syr-Action`, as base64url.
- `@slyng/bot` signs by itself: `client.as(grant).channels.send(…)`.
- A bot acting as itself signs with its [own key](/specs/bot-grants#a-key-for-the-bot-itself). `did` is the bot, and `grant` is the entry in the bot's own key tree. It needs no grant from a person.

## Security

- **Repeating an action** is caught by the nonce, and by the time limit after that.
- **Moving it elsewhere** fails because `site` and `target` are signed.
- **A dishonest site** can hide actions, or refuse them. It can't make up one in someone's name on another site. If it holds the key it signs with, it could make up actions on itself, which is why device keys are better.
- **Copying a proof** shows that someone said something. People in private conversations may not want that. So the site gives no proof and no salt for direct messages and groups, and the app has no **Copy proof** there.

## Open questions

- Signed private messages can't be denied later. Should direct messages use something that convinces only the people in the conversation?

## Changes

- **0.1**: first version.
