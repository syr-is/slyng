---
title: Identity
description: How accounts work in Slyng, where your ID comes from, and how one identity can be used on many sites without any of them owning it.
status: available
since: '1.0'
order: 0
---

On most chat apps your account is a row in the company's database. In Slyng, your account is a key that belongs to you. A site can store that key for you, but the ID made from it stays yours when you leave.

## The short version

1. When you make an account, Slyng creates a **root key**: a secret half that signs, and a public half that anyone can use to check a signature.
2. Your ID is made from the public half. It looks like `did:syr:z6Mk…` and is called a [DID](/identity/dids).
3. The place that looks after your account is your **home**. It can be a Slyng site, a syr, or any other software that follows the [specifications](/specs).
4. When you use another site, your home asks you, and then signs an approval. That site gets a key of its own and [never sees your password or root key](/identity/sign-in).
5. If you change homes, you take the root key along and [your ID stays the same](/identity/moving).

```mermaid
flowchart LR
    Y["You<br/>password or device"] --> H["Your home<br/>keeps the locked root key"]
    H -->|"approval, signed by the root key"| A["chat.example"]
    H -->|"another approval"| B["games.example"]
```

## How Slyng and syr belong together

[syr](https://github.com/syr-is/syr) is a separate project: a home for identities, with profiles, posts and files. The name stands for **Self Yield Identity Representation**. You make the representation of yourself, from your own key, and nobody issues it to you or can take it back. syr defined the kind of ID that Slyng uses and the way sites sign people in.

```mermaid
flowchart TD
    K["Your root key<br/>at your home or on your device"] -->|"makes"| D["Your DID"]
    D -.->|"listed, if you want"| R["Registry"]
    R -.->|"points to"| H
    H["Your home<br/>Slyng, syr or other software"] -->|"keeps"| P["Profile, posts and files"]
    H -->|"signs you in, with your approval"| S["Other sites"]
```

Slyng speaks the same language, in both directions:

- **Slyng accepts identities from elsewhere.** You can sign in with an account from a syr, from another Slyng site, or from any other home that follows the [specifications](/specs/platform-sign-in).
- **Slyng is also a home.** If you make a local account, it creates a full identity. You don't need a syr anywhere.

Some words that you may meet in the syr documentation:

| Word      | In plain words                                                                                                    |
| --------- | ----------------------------------------------------------------------------------------------------------------- |
| **Aegis** | Your root key, locked with your password and stored by your home. This is what you get with a normal account.     |
| **Sigil** | A small file with your root key, locked with a passphrase that you choose. syr can export one.                    |
| **Syner** | The syr project's app that keeps the root key on your own device, so that no home has it. It approves by signing. |

[Where your keys live](/identity/where-keys-live) compares them.

## What to read next

- [DIDs](/identity/dids): what an ID contains, and what it tells others about you
- [Where your keys live](/identity/where-keys-live): password account or your own device
- [Signing in to a site](/identity/sign-in): what you approve, and what the site gets
- [Moving to another home](/identity/moving)
- [Recovery and new keys](/identity/rotation-and-recovery): forgotten passwords and stolen keys
- [Trust](/identity/trust): what others can believe about you, and when to use a second identity

::: planned 1.4
Slyng 1.4 is planned to let keys pass on a limited part of their power, so that a bot can act for you and you can stop it at any time. Read about [key trees](/identity/key-trees) and [credentials](/identity/credentials), which let you prove something that another party says about you.
:::

If you are writing software, the exact rules are in [Sign-in between sites](/specs/platform-sign-in).
