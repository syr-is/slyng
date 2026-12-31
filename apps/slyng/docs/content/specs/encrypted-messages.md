---
title: Encrypted direct messages
description: The device log, conversation keys, message format and comparison codes behind end-to-end encrypted direct messages.
status: available
since: '1.1'
order: 22
spec: '0.1'
---

Two people can turn on end-to-end encryption for their direct messages. From then on the server stores messages and files that it can't open. This page describes the format, for people who want to check it or write another client. To use it, read [Encrypted messages](/using/encrypted-messages).

It works for direct messages between two people. Groups, server channels and conversations with bots can't be encrypted.

## Building blocks

- Public keys are uncompressed P-256 points (65 bytes). Hashes are SHA-256. Both are written in base64url without padding.
- **Signing** is ECDSA on P-256 with SHA-256. The signature is 64 bytes. What gets signed is always a label, a newline, and the text. The label keeps a signature of one kind from being used as another.
- **Sealing** is AES-256-GCM with a random nonce of 12 bytes, which comes first in the result. A `context` goes in as additional data, and opening fails if it differs.
- **A shared key** between two devices comes from ECDH and then HKDF with SHA-256, an empty salt, and as `info` the text `slyng message key v1` followed by the two public keys, sorted, with a newline before each.

Signed statements are sent as `body`, the exact JSON text that was signed, and `signature`. Don't write the JSON again before you check it, because the text could come out differently.

## Devices

Each browser or app is a device. It makes two key pairs, one for sealing and one for signing, and keeps the private halves where they can be used but not read out. Its ID is the hash of the two public keys with a dot between them: `{seal_key}.{sign_key}`.

An account has a **device log**. Every entry is signed with the label `slyng device log v1`:

```json
{
	"did": "did:syr:z6Mk…",
	"prev": "hash of the entry before, or null",
	"by": "ID of the device that signs",
	"at": "2026-12-30T10:00:00.000Z",
	"add": { "seal_key": "B…", "sign_key": "B…" }
}
```

An entry has either `add` or `remove`, which holds a device ID. The hash of an entry covers the label, a newline and its body.

To read a log, start with the first entry and stop at the first one that breaks a rule:

1. `did` is the account, and `prev` is the hash of the entry before.
2. The first entry adds the device that signs it. Its hash is the **root** of the log.
3. Every later entry is signed by a device that is in the log at that point.
4. At least one device is left.

The server can hold back the end of a log. It can't change it or add to it.

### Adding a device

A new device asks, and one you already have approves it. Both show 20 digits made from the root of the log and the ID of the new device, and you check that they match. The approving device then sends three things: the signed log entry, every conversation key it has, sealed for the new device, and a sealed list of the people and conversations it knows. The new device only trusts the account after you confirm the digits there too.

If you have no device left, you start a new log. You lose access to the older encrypted messages, and the people you write to are asked to accept your new code.

## Conversation keys

A conversation has one random key of 32 bytes at a time. The period in which it is used is an **epoch**. The device that makes the key signs this statement, with the label `slyng epoch v1`:

```json
{
	"channel": "channel:…",
	"epoch": 3,
	"heads": ["hash", "hash"],
	"key": "hash of the key",
	"by": "device ID"
}
```

`heads` are the hashes of the last entry in both people's logs. They decide which devices get the key. It is sealed for each of those devices with the key shared with that device, and this context, as JSON without spaces:

```json
["channel:…", 3, "ID of the sealing device", "ID of the receiving device"]
```

Epochs are numbered from 1. A new one is needed as soon as either person's log has changed. The server refuses messages under an old one with `409`, and the app makes a new key and tries again. The first epoch turns encryption on, and there is no way to turn it off.

## Messages

```json
{
	"id": "a UUID chosen by the sender",
	"kind": "message",
	"epoch": 3,
	"device": "device ID",
	"data": "base64url",
	"signature": "base64url"
}
```

`kind` is `message` or `edit`. An edit keeps the `id` of the message it changes. Inside `data` is this JSON:

```json
{
	"text": "See you at eight",
	"at": "2026-12-30T10:00:00.000Z",
	"reply_to": [],
	"attachments": []
}
```

To send it:

1. Fill the JSON up with spaces to the next multiple of 256 bytes, so that its size says little about the text.
2. Seal it with the key of the epoch. The context is JSON without spaces: `["slyng message v1", channel, sender's DID, device, epoch, id, kind]`.
3. Sign the context, a newline and `data`, with the label `slyng message v1`.

Both people have the key, so only the signature shows which of them wrote something. A reader checks that the device belonged to the sender in that epoch, then the signature, and only then opens the message. The app also remembers which `id` it saw on which message, so that the server can't show one text twice or as an edit of another message.

`at` is when the sender's clock says it was written. If the server's date differs by more than 5 minutes, the app shows both.

### Limits

| What                 | Limit                     |
| -------------------- | ------------------------- |
| Text                 | 4000 characters (the app) |
| `data`               | 60 000 characters         |
| Files in one message | 10                        |
| Replies in one       | 5                         |
| One encrypted file   | 100 MB                    |

## Files

Each file gets its own random key. It is sealed with the context `slyng file v1` and uploaded. The file's address, key, name, type and size are inside the encrypted message.

## Knowing it's the right person

The two people have a code of 30 digits. It is made [like the one for calls](/specs/call-keys), from the line `slyng conversation code v1` and one line for each person with their DID and the root of their log. The 20 digits for a new device use four groups, from the lines `slyng approval code v1`, the root, and the device ID.

An app remembers the log it saw first for each person. A log that only grew is accepted. A log that started over is not: nothing can be sent until you accept the new code.

An app also remembers which conversations are encrypted and with whom. If the server later claims that one isn't, the app still won't send plain text.

## Requests

All paths start with `/api`. The [HTTP API](/reference/http-api) has the details.

| Request                             | What it does                                     |
| ----------------------------------- | ------------------------------------------------ |
| `GET /encryption/devices`           | Your log, and devices that wait for approval     |
| `POST /encryption/devices`          | Register the first device, or start over         |
| `POST /encryption/devices/requests` | Ask for approval                                 |
| `POST /encryption/devices/approve`  | Approve a device                                 |
| `POST /encryption/devices/remove`   | Remove a device                                  |
| `GET /channels/{id}/encryption`     | Both logs, the epochs, and the keys for a device |
| `POST /channels/{id}/encryption`    | Start a new epoch                                |

Messages go through the normal message endpoints, with the object above as `encrypted` and nothing else.

## What this doesn't do

- **The server still sees** who writes to whom and when, reactions, roughly how long messages are and how big files are.
- **It can hold messages back**, change their order, or show an older version of an edit.
- **Old messages aren't protected from a stolen device.** The key only changes when devices do, and a device can read everything it has keys for.
- **A removed device** keeps what it already received.
- **Signatures can be shown to others.** They prove which device wrote a message, so an encrypted message can't be plausibly denied later.
- **The first look matters.** If nobody compares the code, a server that lied from the very start would go unnoticed.
- **The web app comes from the server.** Whoever runs it could send altered code. See [Trust](/identity/trust).
- Older messages stay as they were when encryption is turned on.

::: planned 1.4
Devices get a third key, and conversation keys are sealed with ML-KEM-768 together with P-256. Everyone's device log starts again as version 2, signed by a device from the older one. `GET /encryption/devices/keys` returns all conversation keys of a device, to pass them on. See [Post-quantum keys](/specs/post-quantum#encrypted-messages).
:::

## Changes

- **0.1**: first written version. It describes what Slyng has done since 1.1.
