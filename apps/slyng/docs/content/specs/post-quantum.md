---
title: Post-quantum keys
description: How identities, calls and encrypted messages get keys that a quantum computer can't break, and what the new kind of ID contains.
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

An identity made in this way has two root keys, of the kinds Ed25519 and ML-DSA-65.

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

Whatever opens the first key also opens the second: the password, the recovery code or an export. Nobody has to save anything again.

A holder MAY make the second key independently, for example inside a security chip. Then it needs a backup of its own. Verifiers can't tell the difference and don't need to.

::: warning
Whoever has the seed has both keys. If a seed may have been stolen, [replace the root key](/identity/rotation-and-recovery). This protects against quantum computers, not against thieves.
:::

## The new ID

An older ID contains the Ed25519 key itself, so whoever breaks that key owns the ID. A new one contains the hash of a small record with both keys:

```json
{
	"type": "syr.genesis/0.1",
	"root": "z6Mk…",
	"pq_root": "ukSQ…",
	"next": null,
	"created_at": "2027-03-01T10:00:00Z",
	"nonce": "3f0c5a9e7b1d42868c1e0f7a5b3d9264"
}
```

1. Turn the record into [canonical text](/specs#signing-in-all-of-them) and take its SHA-256.
2. Put `0x12 0x20` before it, and write the result as multibase base58btc. It starts with `zQm`.
3. The ID is `did:syr:` and that text. It is about as long as an older one.

- `nonce` is random, 16 to 64 characters long.
- `next` is kept free for the fingerprint of a backup key. Until that has a specification, `next` MUST be `null`.
- The record has no signature. Whoever has the ID can check that a record belongs to it.
- Software MUST refuse the ID if it can't get the record, and MUST NOT accept a record with members it doesn't know.

The home publishes the record at `endpoints.genesis` in the [identity manifest](/specs/platform-sign-in#the-identity-manifest), and sends it with the sign-in proof as `genesis`. The answer is JSON with the record as `data`, as for the list of root keys. Software that only knows older IDs refuses a new one cleanly, because the first bytes differ.

In the DID document, the second key is listed as `#root-pq` with the type `Multikey`, next to `#root`.

## Signatures

Whatever a root key signs has both signatures, `signature` and `pq_signature`: approvals of sites, registry entries, and new root keys. A verifier takes the current root keys from the record and the list below, and refuses anything where one signature is missing or wrong.

### Replacing the root keys

Both keys are replaced together:

```json
{
	"type": "syr.rotation/0.2",
	"did": "did:syr:zQm…",
	"seq": 1,
	"previous": "sha256-…",
	"root": "z6Mk…",
	"pq_root": "ukSQ…",
	"rotated_at": "2027-04-01T10:00:00Z",
	"signature": "z…",
	"pq_signature": "u…"
}
```

- `previous` is the [ID](/specs#signing-in-all-of-them) of the rotation before, or of the record for the first one.
- Both signatures are made with the keys **before** this one.
- `seq` counts up from 1 without gaps, and `rotated_at` never goes back.
- A list MUST NOT have more than 100 entries.

Older IDs keep [their own form](/specs/platform-sign-in#replacing-the-root-key) of this list.

## Moving from an older ID

An older ID can't be turned into a new one, because it says something else. So the person gets a new ID, and the older one says where it went:

```json
{
	"type": "syr.moved/0.1",
	"did": "did:syr:z6Mk…",
	"to": "did:syr:zQm…",
	"moved_at": "2027-03-01T10:00:00Z",
	"signature": "z…"
}
```

- The current root key of the older ID signs it. That is the only key it has.
- The home publishes it at `endpoints.moved` in the manifest of the older ID, as `data`. It MUST NOT take it back while the account exists. When the account is deleted, the home answers for both IDs that they are gone.
- The other addresses in the manifest of the older ID lead to the new one, so that links go on working.
- Bots from before 1.4 have no statement, because their site threw the older key away. The site moves them on its own word and only leads from one ID to the other, so no other site can check that move.
- An ID moves once, and only from the older kind to the new one.
- Another site MAY show that the two belong together. It MUST NOT hand an account over because of this statement alone: once Ed25519 can be broken, anybody could make one.

How Slyng does this for the people on a site is in the [migration plan](/roadmap/post-quantum-migration).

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

There is no mixed mode. If a call had one person with an older app, **the whole call** could be opened later by whoever recorded it. So the site MUST refuse a token without `pq_key_hash`, and older apps and bots say that they need an update.

[The comparison code](/specs/call-keys#the-comparison-code) covers the hashes as well. Its first line becomes `slyng call code v2`, and the line for each person is `{did} {P-256 key} {ML-KEM key hash}`, with the hash written as in `pq_key_hash`. Everything else stays the same.

## Encrypted messages

Each device gets a third key pair, of the kind ML-KEM-768. The [device log](/specs/encrypted-messages#devices) gets a version 2 in which the keys of a device are `seal_key`, `sign_key` and `kem_key`, and entries are signed with the label `slyng device log v2`.

A device that is trusted in the older log starts the new one. Its first entry names the older log and has a second signature, made with the key that the older log knows:

```json
{
	"did": "did:syr:zQm…",
	"prev": null,
	"by": "device ID",
	"at": "2027-03-01T10:00:00.000Z",
	"add": { "seal_key": "…", "sign_key": "…", "kem_key": "…" },
	"follows": { "did": "did:syr:z6Mk…", "root": "…", "head": "…", "by": "older device ID" }
}
```

- An app that knew the older log checks `follows` against it, and accepts the new log without a warning. Anything else is treated as a [reset](/specs/encrypted-messages#devices), with the usual warning.
- Conversation keys are sealed as in calls, with `slyng message key v2` as the label.
- The device seals the conversation keys it has once more for itself, and the site then deletes the old copies. Backups keep them until they are deleted too.
- Other devices of the person are approved again with the 20 digits.
- An app MUST NOT accept an older log from someone whose newer one it has seen.
- Browsers can keep a P-256 key so that no script can read it. For ML-KEM most can't yet. The app MUST encrypt the ML-KEM key with an AES key that can't be exported before it stores it.

What somebody has already recorded can't be protected afterwards.

## Keys that sign every day

Keys of sites, devices and bots stay Ed25519 or P-256 for now. An ML-DSA signature is about 50 times as large, and a message can carry several.

They have to change before quantum computers can break them, since a site's key is part of [signing in](/specs/platform-sign-in#4-what-the-site-checks). How is part of the [key trees](/specs/key-trees) draft.

## Security

- **Going back to the old way** is the main attack. New IDs rule it out, because the ID itself says that there are two keys. For calls and messages, apps refuse the old way.
- **A home that holds the key** can still do what it could before. The second key doesn't make a dishonest home honest.
- **Older IDs stay as weak as they are.** Someone who keeps one has a single key, and has to move before Ed25519 can be broken.
- **Large input.** Limit the length of keys, signatures and lists before you decode them.

## Open questions

- ML-DSA-65 or the smaller ML-DSA-44? Apple's Secure Enclave offers 65 and 87, which is why 65 is written here.
- How should other sites deal with someone who has moved? Today they meet a new person.
- Nobody has measured the time it takes on older phones.

## Changes

- **0.1**: first version.
