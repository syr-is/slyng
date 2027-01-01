---
title: Specifications
description: The exact rules behind Slyng's identities, keys, bots and streams, for people who write software that has to agree with it.
status: available
since: '1.3'
order: 0
---

These pages are for building something that works with Slyng, or for checking that Slyng does what it says. If you want to understand the ideas first, start with [Identity](/identity).

## What works today, and what doesn't yet

| Specification                                          | Status               |
| ------------------------------------------------------ | -------------------- |
| [The did:syr method](/specs/did-syr)                   | Works today          |
| [Registry](/specs/registry)                            | Works today          |
| [Sign-in between sites](/specs/platform-sign-in)       | Works today          |
| [Call keys](/specs/call-keys)                          | Works today          |
| [Encrypted direct messages](/specs/encrypted-messages) | Works today          |
| [Account exports](/specs/exports)                      | Works today          |
| [Key trees](/specs/key-trees)                          | Works on one site    |
| [Key status and verification](/specs/key-status)       | Works on one site    |
| [Bot grants](/specs/bot-grants)                        | Works on one site    |
| [Signed actions](/specs/signed-actions)                | Works on one site    |
| [Dashboards](/specs/dashboards)                        | Works today          |
| [Sign in with Slyng](/specs/sign-in-with-slyng)        | Works today          |
| [Credentials](/specs/credentials)                      | Draft, not scheduled |
| [Streams](/specs/streams)                              | Works today          |
| [Post-quantum keys](/specs/post-quantum)               | Works today          |

"Works on one site" means that the site where something happens also keeps and checks the keys for it. The parts of those pages that need several sites are marked as drafts.

Drafts are ideas that no release is planned for. Building them will show that some of it is wrong, and then the text changes. Each one lists its open questions and what changed between versions. If you see a problem, [open an issue](https://github.com/syr-is/slyng/issues).

## How they fit together

```mermaid
flowchart TD
    PQ["Post-quantum keys"] --> DID["did:syr and registry"]
    DID --> SI["Sign-in between sites"]
    PQ --> CK["Call keys and encrypted messages"]
    SI --> KT["Key trees and key status"]
    KT --> BG["Bot grants"]
    KT --> SA["Signed actions"]
    BG --> SA
    SI --> SW["Sign in with Slyng"]
    KT --> CR["Credentials<br/>draft"]
```

Each one builds on those above it. Exports, streams and dashboards stand on their own.

## How to read them

- **MUST**, **MUST NOT**, **SHOULD** and **MAY** in capitals have the meaning of [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) and [RFC 8174](https://www.rfc-editor.org/rfc/rfc8174).
- A **site** is any installation of software that follows these specifications, named by its origin, such as `https://chat.example`. Slyng and syr are two such programs. Anyone can write another, and the rules are the same for all of them.
- A **home** is the site that looks after somebody's identity. A **server** is a community inside a site, for software that has them.
- Times are RFC 3339 in UTC, such as `2027-02-10T12:00:00Z`.

## Writing your own

You don't need any code from Slyng or syr, and nobody has to approve your software. Implement the parts that fit what you make:

| Your software                           | Needs                                                                                                                                       |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Lets people sign in with their identity | [did:syr](/specs/did-syr) and the site's side of [sign-in between sites](/specs/platform-sign-in)                                           |
| Is a home for identities                | [did:syr](/specs/did-syr) and the home's side of the same page                                                                              |
| Shows who signed what                   | [Signed actions](/specs/signed-actions)                                                                                                     |
| Lets bots act for people                | [Key trees](/specs/key-trees), [key status](/specs/key-status), [bot grants](/specs/bot-grants) and [signed actions](/specs/signed-actions) |
| Only checks what others signed          | [Key trees](/specs/key-trees) and [key status](/specs/key-status)                                                                           |
| Lets other websites sign people in      | [Sign in with Slyng](/specs/sign-in-with-slyng)                                                                                             |
| Shows dashboards of bots                | [Dashboards](/specs/dashboards)                                                                                                             |

- **Names in the formats belong to the protocol, not to a product.** `did:syr`, `/.well-known/syr`, `"name": "syr"` in the manifest and types such as `syr.grant/0.1` stay the same whatever your software is called. Changing them breaks compatibility. Types that start with `syr.` are about identities, keys and what they sign. Those that start with `slyng.` are about calls, streams and dashboards, and other software uses them unchanged as well.
- **Don't check which software a site runs.** Software MUST decide by what a site publishes and what is signed, never by its product name.
- Where a page says what Slyng does, it describes one implementation. The MUST and SHOULD rules are for everyone.

## Signing, in all of them

Grants and actions share these rules with sign-in and key rotation:

1. A signed statement is a JSON object. Everything except `signature` is turned into text with [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785) (JCS), which gives the same bytes on every system.
2. The signature is Ed25519 over those bytes, written as multibase base58btc (it starts with `z`).
3. Public keys are the 32 bytes of the Ed25519 key after the prefix `0xed 0x01`, as multibase base58btc. They start with `z6Mk`.
4. The **ID** of a statement is `sha256-` and the unpadded base64url SHA-256 of the same bytes.
5. Every new statement has a `type` with its version, such as `syr.grant/0.1`. Software MUST refuse a `type` it doesn't know, and unknown members, and MUST NOT accept a statement of one type where another is expected.

[Post-quantum keys](/specs/post-quantum) add a second signature, `pq_signature`, to what a root key signs. It is left out of the canonical text as well.

The [credentials](/specs/credentials) draft and its presentations are the exception. They follow the W3C rules for `type`, IDs, unknown members and what a signature covers. The requests on that page follow the rules above.

The [schemas](/schemas/key-trees.json) and [test vectors](/vectors/key-trees.json) for key trees are files you can use in your own tests.
