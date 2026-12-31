---
title: Call keys
description: How people and bots in a call agree on keys, how sound and video are encrypted with them, and how the comparison code is made.
status: available
since: '1.1'
order: 21
spec: '0.1'
---

Every call in Slyng is end-to-end encrypted, in servers as well as in direct and group messages. The server and LiveKit pass on the sound, the video and the keys, and can open none of them. This page has what another program needs to take part. If you want to know what it means for you, read [Calls](/using/calls).

The code is in [`packages/ts/call-keys`](https://github.com/syr-is/slyng/tree/main/packages/ts/call-keys), under the MIT licence. The apps and `@slyng/bot` both use it. Bots can join calls since 1.3.

## Getting into the room

1. Make a key pair for ECDH on the curve P-256. Use it for this call only. If your connection breaks and you come back, you may keep the same pair, so that the comparison code stays the same.
2. Send the public key to `POST /api/voice/token`:

```json
{
	"channel_id": "channel:general",
	"public_key": "B…"
}
```

The public key is the uncompressed point (65 bytes) in base64url without padding. That is 87 characters, and the first one is always `B`. Anything else is refused with `400`, so an app without encryption can't join a call at all.

The answer has a LiveKit `url` and a `token`. The token has to be used within 10 minutes, or within one minute for a bot. The room is called `voice:` and the ID of the channel. In the room, your LiveKit identity is your DID, and your metadata is JSON that the server wrote:

```json
{ "did": "did:syr:z6Mk…", "public_key": "B…" }
```

Everyone in the room reads the public keys of the others from there.

## The key two people share

For each other person in the call:

1. Do ECDH with your private key and their public key, which gives 32 bytes.
2. Put them through HKDF with SHA-256 and an empty salt. The `info` is this text in UTF-8, where the two public keys are sorted:

```text
slyng call key v1
{smaller public key}
{larger public key}
```

The result is an AES-256-GCM key that only the two of you have. It is used for sending other keys, never for sound or video.

## Media keys

Each person encrypts their own sound and video with a **media key**: 32 random bytes and a number, the `epoch`, which starts at 0 and goes up by one with each new key.

To send it to someone, encrypt these 36 bytes with the key you share with them:

| Bytes | What                                   |
| ----- | -------------------------------------- |
| 4     | `epoch`, an unsigned big-endian number |
| 32    | The media key                          |

Use a random nonce of 12 bytes. The additional data is the channel ID, a newline, and **your** DID, so nobody can send your own message back to you as if it were theirs. The message is the nonce followed by the ciphertext and its tag, 64 bytes in all.

It goes out as a reliable LiveKit data message to that one person, with one of two topics:

| Topic                | Content                                          |
| -------------------- | ------------------------------------------------ |
| `slyng.call-key`     | A sealed media key                               |
| `slyng.call-key.ask` | One byte, `1`. It asks for the current key again |

LiveKit's own encryption for data messages is off, because these messages are how the keys arrive.

## When keys change

```mermaid
sequenceDiagram
    participant A as Ines
    participant B as Omar
    participant C as Mei, joining
    C->>A: Key 0 of Mei
    C->>B: Key 0 of Mei
    A->>B: Key 1 of Ines
    A->>C: Key 1 of Ines
    B->>A: Key 1 of Omar
    B->>C: Key 1 of Omar
    Note over A,B: After 400 ms they start using key 1
```

- Set your first key before you connect, so that nothing can go out without one. Once you are in, send it to everyone who is there.
- When somebody joins or leaves, make a new key and send it to everyone who is there now. Wait 400 milliseconds, then start using it. If more people come or go in the meantime, do it once more afterwards.
- Because of this, someone who joins can't open what was said before, and someone who left can't open what is said later.
- Ask for a key again every second as long as you have none from somebody, or if something they sent couldn't be decrypted. After a reconnect, ask everyone.
- Answer such a request only if that person was in the call when you made your current key. Otherwise they get the next one, which is already on its way.
- Ignore a key with a lower `epoch` than the one you have, and any message that doesn't open.
- Keep the last 16 keys of each person, since older frames can still arrive.

## Sound and video

Frames are encrypted the way LiveKit's own client does it, with 256-bit keys. The media key goes through HKDF with SHA-256, the salt `LKFrameEncryptionKey` and an `info` of 128 zero bytes. That gives an AES-256-GCM key. An encrypted frame looks like this:

```text
clear bytes | ciphertext | tag (16) | nonce (12) | 0x0C | key index (1)
```

- The key index is `epoch` modulo 16.
- The clear bytes stay readable and are the additional data. They are 1 byte for Opus sound, 10 bytes for a VP8 keyframe and 3 bytes for any other VP8 frame. The server needs them to find keyframes.
- A nonce must never be used twice with the same key.
- Drop everything that doesn't decrypt. The apps also drop media that the server marks as "not encrypted", so the server can't switch encryption off.

LiveKit's client can work out a next key by itself, which is called ratcheting. Slyng has that switched off, so a wrong key only means a dropped frame.

Bots made with `@slyng/bot` send and receive Opus and VP8.

::: planned 1.4
Other video formats, several sound tracks and subtitles are described in [Streams](/specs/streams). They are to use the same media keys.
:::

## The comparison code

The server hands out the public keys, so it could put its own in between. To rule that out, people compare 30 digits, which the app shows under "Call encryption".

1. Write a line for each person in the call, yourself included: their DID, a space, and their public key. Sort the lines.
2. Put the line `slyng call code v1` in front, and join everything with newlines.
3. Take the SHA-512 of that text.
4. For each of six groups, take the next 5 bytes as a big-endian number, and write its remainder after dividing by 100 000 with five digits.

Everyone gets the same digits only if everyone sees the same people with the same keys. The code changes whenever somebody joins or leaves.

## What this doesn't do

- **The server still knows** who is in a call, when, and who is speaking.
- **Keys aren't signed by anyone's identity.** Only the comparison shows that the server didn't swap them. A call where nobody compares is safe from a server that only listens, and open to one that actively interferes.
- **People in a call hold each other's keys.** The encryption keeps others out. It doesn't prove to a third person who said something.
- **The web app comes from the server.** Whoever runs it could send you altered code. See [Trust](/identity/trust).
- **A bot in a call** can hear and see everything, like anyone else there. It shows up in the list of people.
- Browsers that can't encrypt calls can't join them.

::: planned 1.4
Calls use ML-KEM-768 together with P-256, so that a recording can't be opened by a quantum computer later. The request for a token then needs `pq_key_hash`, sealed keys are longer and have a topic of their own, and the comparison code starts with `slyng call code v2`. Programs that only know what this page describes can't join anymore. See [Post-quantum keys](/specs/post-quantum#calls).
:::

## Changes

- **0.1**: first written version. It describes what Slyng has done since 1.1.
