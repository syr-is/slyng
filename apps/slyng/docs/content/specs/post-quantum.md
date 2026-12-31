---
title: Post-quantum keys
description: How identities, calls and encrypted messages get keys that a quantum computer can't break, without changing anyone's ID.
status: planned
since: '1.4'
order: 9
spec: '0.1'
---

A large enough quantum computer could work out a private key from its public key, for every kind of public key that Slyng uses today. No such computer is known to exist. This page adds keys that are believed to hold up against one. How people get there is in the [migration plan](/roadmap/post-quantum-migration).

## What is at risk

| Part                                                | Today                          | Risk                                                         |
| --------------------------------------------------- | ------------------------------ | ------------------------------------------------------------ |
| Calls and encrypted messages                        | ECDH on P-256                  | **Now.** Someone can record them today and open them later   |
| Root keys, and what they sign                       | Ed25519                        | Later. A forger needs the computer at the time of the attack |
| Keys of sites and devices, and what they sign       | Ed25519, ECDSA on P-256        | Later, in the same way                                       |
| Passwords, sealed files, exports, sessions, tokens  | Argon2id, AES-256-GCM, SHA-256 | None that needs a change                                     |
| Connections to a site, passkeys, signed app updates | Set by others                  | Follows browsers, servers and Tauri. Not part of this page   |

So encryption comes first, although identities are the larger piece of work.

## Two keys at once

New keys are used **together with** the old ones, never instead of them. The new algorithms are young, and the libraries for them that run in browsers haven't had an independent audit. An attacker has to break both.

| Use                 | Old kind | Added      | Public key  | Signature or sealed secret |
| ------------------- | -------- | ---------- | ----------- | -------------------------- |
| Signing with a root | Ed25519  | ML-DSA-65  | 1,952 bytes | 3,309 bytes                |
| Agreeing on a key   | P-256    | ML-KEM-768 | 1,184 bytes | 1,088 bytes                |

They are standardised in [FIPS 204](https://csrc.nist.gov/pubs/fips/204/final) and [FIPS 203](https://csrc.nist.gov/pubs/fips/203/final).

- An ML-DSA-65 public key is written as multibase base64url (it starts with `u`) after the prefix `0x91 0x24`. Signatures are multibase base64url without a prefix.
- ML-DSA signs the same bytes as Ed25519 does, with the context `syr/0.1`.
- A statement signed by both has `signature` and `pq_signature`. Neither covers the other, and [the canonical text](/specs#signing-in-all-of-them) leaves out both.
- Both MUST be good. Software MUST NOT treat one of them as enough where two are expected.

## The second root key

Every identity gets a second root key of the kind ML-DSA-65. The DID and the Ed25519 key stay.

### Made from the same seed

An Ed25519 private key is stored as a **seed** of 32 random bytes. The public key is calculated from a hash of the seed. A quantum computer could undo the calculation, but not the hash, so it doesn't get the seed. [Research on blockchains](https://eprint.iacr.org/2025/1368) relies on the same property.

That gives the second key without storing anything new:

```text
ML-DSA seed = HKDF-SHA-256(
  key:  the Ed25519 seed, 32 bytes
  salt: empty
  info: "syr root ml-dsa-65 v1"
  length: 32 bytes
)
```

Whatever opens the old key also opens the new one: the password, the recovery code, an export, a Sigil file. Nobody has to save anything again.

A holder MAY make the second key independently, for example inside a security chip. Then it needs a backup of its own. Verifiers can't tell the difference and don't need to.

::: warning
Whoever has the seed has both keys. If a seed may have been stolen, [replace the root key](/identity/rotation-and-recovery) as well. This protects against quantum computers, not against thieves.
:::

### Announcing it

```json
{
	"type": "syr.pq-root/0.1",
	"did": "did:syr:z6Mk…",
	"seq": 0,
	"root": "z6Mk…",
	"pq_root": "ukSQ…",
	"previous": null,
	"created_at": "2027-03-01T10:00:00Z",
	"signature": "z…",
	"pq_signature": "u…"
}
```

| Member         | Meaning                                                                                                                                      |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `seq`          | Which root key this belongs to: `0` for the first one, otherwise the `seq` of its [rotation](/specs/platform-sign-in#replacing-the-root-key) |
| `root`         | That root key                                                                                                                                |
| `previous`     | The ID of the statement for the root key before, or `null` if that one had none                                                              |
| `signature`    | Made with `root`                                                                                                                             |
| `pq_signature` | Made with `pq_root`, which shows that the signer has it                                                                                      |

If `previous` isn't `null`, the statement also has `previous_signature`, made with the `pq_root` before. It is left out of the canonical text like the other two. Without it, somebody who broke the Ed25519 key could rotate the identity to keys of their own.

The home publishes the list at `endpoints.pq_roots` in the [identity manifest](/specs/platform-sign-in#the-identity-manifest), and sends it with the sign-in proof as `pq_roots`. The proof also gets `pq_signature` over the approval.

**Nothing that exists changes.** The rotation list, approvals and registry entries keep their form and their Ed25519 signature. Software that doesn't know the new members ignores them and goes on working. That is why there doesn't have to be one day on which everybody switches.

### What a verifier does

1. Check the rotation list as before.
2. Check each `syr.pq-root` statement: its `root` is the one that the rotation list has at that `seq`, and every signature is good.
3. If there is a statement for the current root key, demand both signatures on everything that the root key signs.
4. Remember the statements. From then on, refuse this identity without them, with other ones in their place, or with a root key that has none.

Step 4 is the important one. An attacker who can forge Ed25519 would simply claim that the second key never existed.

### The first one that you see

An older DID contains only the Ed25519 key. After quantum computers arrive, anybody could make a first `syr.pq-root` for it, and a site that never met the person couldn't tell which is real. Time decides: the real one existed first.

A **stamp** shows when a statement was seen:

```json
{
	"type": "syr.pq-stamp/0.1",
	"did": "did:syr:z6Mk…",
	"statement": "sha256-…",
	"seen_at": "2027-03-01T10:00:05Z",
	"signer": "https://registry.example",
	"signature": "z…",
	"pq_signature": "u…"
}
```

- A [registry](/specs/registry) gives a stamp for the first valid statement of a DID, keeps it for good, and MUST NOT stamp another one with the same `seq`.
- Homes SHOULD get stamps from at least two registries and publish them next to the statement.
- Each site picks the registries it believes, and a **cutoff**: a date after which a first statement for an older DID needs a stamp from before that date, unless the site knew the statement already or gets it from the home that it already had on record for the DID.

## IDs for new identities

A new kind of ID avoids that problem, because it contains a hash and not a key:

```json
{
	"type": "syr.genesis/0.1",
	"root": "z6Mk…",
	"pq_root": "ukSQ…",
	"next": null,
	"created_at": "2027-06-01T10:00:00Z",
	"nonce": "Z2VuZXNpcy1ub25jZS0x"
}
```

1. Turn the record into canonical text and take its SHA-256.
2. Put `0x12 0x20` before it, and write the result as multibase base58btc. It starts with `zQm`.
3. The ID is `did:syr:` and that text. It is about as long as today's.

The record has no signature. Whoever has the ID can check that a record belongs to it. The home publishes it at `endpoints.genesis` and sends it with the sign-in proof as `genesis`. The rotation list starts from its `root`, and the list of second keys from its `pq_root`, so no stamp is needed.

`next` is kept free for the fingerprint of a backup key. Recovery gets its own specification, and until then `next` MUST be `null`.

Software that only knows older IDs refuses these cleanly, because the first bytes differ. A home MUST NOT make them for people until the sites they are likely to use understand them.

::: note
An existing DID never turns into one of these. It is written into messages, roles and other sites, so changing it would lose more than it protects.
:::

## Calls

Everyone makes an ML-KEM-768 key pair for each call, next to the [P-256 one](/specs/call-keys).

1. `POST /api/voice/token` takes `pq_key_hash`, the SHA-256 of the ML-KEM public key in base64url. The server puts it into the metadata of the person. The key itself is sent in the room, on the topic `slyng.call-key.pq`, because it is too long for the connection address. Receivers MUST check it against the hash.
2. To send a media key, encapsulate to the receiver's ML-KEM key. That gives a secret of 32 bytes and a ciphertext.
3. The sealing key is HKDF with SHA-256 over the ECDH secret followed by the ML-KEM secret, with an empty salt and this `info`:

```text
slyng call key v2
{P-256 key of the sender}
{P-256 key of the receiver}
{ML-KEM key hash of the receiver}
{SHA-256 of the ciphertext}
```

4. The message is the ciphertext followed by the sealed media key as today, 1,152 bytes in all, on the topic `slyng.call-key.v2`.

Someone with an older app gets the media key the old way. Then **the whole call** can be opened later by whoever recorded it, so the app MUST NOT show it as protected. The comparison code covers the hashes as well once everyone in the call has one.

## Encrypted messages

Each device makes an ML-KEM-768 key pair and announces it. The signature is made with the device's own signing key and the label `slyng device pq key v1`:

```json
{
	"did": "did:syr:z6Mk…",
	"device": "device ID",
	"kem_key": "base64url",
	"at": "2027-03-01T10:00:00.000Z"
}
```

This is separate from the [device log](/specs/encrypted-messages#devices) on purpose. Today's apps stop reading a log at the first entry they don't know, so a new kind of entry would lock out people with older apps.

- Conversation keys are sealed as in calls, with `slyng message key v2` as the label. The [context](/specs/encrypted-messages#conversation-keys) stays the same.
- When the last device of both people has announced a key, the next device that is online starts a new epoch. From there on the conversation is protected.
- Devices seal older conversation keys again for their own account in the new way, and the server then deletes the old copies. Backups keep them until they are deleted too.
- An app remembers the ML-KEM key of every device it has seen, and refuses to go back.
- Browsers can keep a P-256 key so that no script can read it. For ML-KEM most can't yet. The app MUST encrypt the ML-KEM key with an AES key that can't be exported before it stores it.

What somebody has already recorded can't be protected afterwards.

## Keys that sign every day

Keys of sites, devices and bots stay Ed25519 or P-256 for now. An ML-DSA signature is about 50 times as large, and a message can carry several.

They have to change before quantum computers can break them, since a site's key is part of [signing in](/specs/platform-sign-in#4-what-the-site-checks). To make that possible without a new design, version 0.2 of the key tree specification gets these rules:

- every public key in a [grant](/specs/key-trees) starts with its kind, and software MUST read it instead of assuming Ed25519
- a grant MAY name a P-256 key, so that phones and computers can [keep it in a security chip](/identity/where-keys-live)
- a grant that the root key signs MUST have both signatures if the identity has a second root key
- a site SHOULD sign its [receipts](/specs/key-status) in both ways. One signature for a batch of them is enough, and it keeps old signatures believable after Ed25519 is broken

## Security

- **Going back to the old way** is the main attack. Everything here depends on remembering what was seen, and on showing honestly when something isn't protected.
- **A home that holds the key** can still do what it could before. The second key doesn't make a dishonest home honest.
- **A registry that lies about time** can help a forger. That is why a site picks more than one.
- **Large input.** Limit the length of keys, signatures and lists before you decode them.

## Open questions

- Who runs registries that others believe, and how many should a site ask?
- ML-DSA-65 or the smaller ML-DSA-44? Apple's Secure Enclave offers 65 and 87, which is why 65 is written here.
- Is one signature for a batch of receipts simple enough to check for software that only wants to verify one message?
- Bots from before 1.4 have no private key, so they can't sign for a second one. Is the word of their site enough?
- None of this has been built or measured, including the time it takes on older phones.

## Changes

- **0.1**: first version.
