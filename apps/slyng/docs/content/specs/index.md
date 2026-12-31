---
title: Specifications
description: The exact rules behind Slyng's identities, keys, bots and streams, for people who write software that has to agree with it.
status: available
since: '1.3'
order: 0
---

These pages are for building something that works with Slyng, or for checking that Slyng does what it says. If you want to understand the ideas first, start with [Identity](/identity).

## What works today, and what is planned

| Specification                                          | Status          |
| ------------------------------------------------------ | --------------- |
| [Sign-in between sites](/specs/platform-sign-in)       | Works today     |
| [Call keys](/specs/call-keys)                          | Works today     |
| [Encrypted direct messages](/specs/encrypted-messages) | Works today     |
| [Account exports](/specs/exports)                      | Works today     |
| [Key trees](/specs/key-trees)                          | Planned for 1.4 |
| [Key status and verification](/specs/key-status)       | Planned for 1.4 |
| [Bot grants](/specs/bot-grants)                        | Planned for 1.4 |
| [Signed actions](/specs/signed-actions)                | Planned for 1.4 |
| [Dashboards](/specs/dashboards)                        | Planned for 1.4 |
| [Sign in with Slyng](/specs/sign-in-with-slyng)        | Planned for 1.4 |
| [Credentials](/specs/credentials)                      | Planned for 1.4 |
| [Streams](/specs/streams)                              | Planned for 1.4 |

Planned specifications are written before the code, so that mistakes are cheap to find. Building them will show that some of it is wrong, and then the text changes. Each one lists its open questions and what changed between versions. If you see a problem, [open an issue](https://github.com/syr-is/slyng/issues).

## How to read them

- **MUST**, **MUST NOT**, **SHOULD** and **MAY** in capitals have the meaning of [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) and [RFC 8174](https://www.rfc-editor.org/rfc/rfc8174).
- A **site** is one Slyng or syr installation, named by its origin, such as `https://chat.example`. A **server** is a community inside a Slyng site.
- Times are RFC 3339 in UTC, such as `2027-02-10T12:00:00Z`.

## Signing, in all of them

The planned specifications share these rules with what Slyng already does for sign-in and key rotation:

1. A signed statement is a JSON object. Everything except `signature` is turned into text with [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785) (JCS), which gives the same bytes on every system.
2. The signature is Ed25519 over those bytes, written as multibase base58btc (it starts with `z`).
3. Public keys are the 32 bytes of the Ed25519 key after the prefix `0xed 0x01`, as multibase base58btc. They start with `z6Mk`.
4. The **ID** of a statement is `sha256-` and the unpadded base64url SHA-256 of the same bytes.
5. Every planned statement has a `type` with its version, such as `slyng.grant/0.1`. Software MUST refuse a `type` it doesn't know, and unknown members, and MUST NOT accept a statement of one type where another is expected.

The planned [credentials](/specs/credentials) and presentations are the exception. They follow the W3C rules for `type`, IDs, unknown members and what a signature covers. The requests on that page follow the rules above.

The [schemas](/schemas/key-trees.json) and [test vectors](/vectors/key-trees.json) for key trees are files you can use in your own tests.
