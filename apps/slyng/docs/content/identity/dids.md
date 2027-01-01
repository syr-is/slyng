---
title: DIDs, your ID
description: What a did:syr ID is made of, how apps find the person behind it, and what it reveals about you to the sites and bots that see it.
status: available
since: '1.0'
order: 1
---

Every person and every bot in Slyng has an ID like this one:

```text
did:syr:z6MkrJVnaZkeFzdQyMZu1cgjg7k1pZZ6pvBQ7XJPt4swbTQ2
```

DID stands for decentralized identifier, a [W3C standard](https://www.w3.org/TR/did-core/). `syr` is the kind of DID, and the long part of this one is a public key: the first root key of that identity.

Since Slyng 1.4, new accounts and bots get an ID that starts with `did:syr:zQm`. It is calculated from a record with two root keys, one of which also holds up against quantum computers. The home gives that record at `/api/identity/{did}/genesis`. [Older accounts can move](/roadmap/post-quantum-migration) to such an ID.

## Why it is so long

A name has to be handed out by somebody, who can also take it back. This ID is calculated from a key, so nobody hands it out. Two people won't get the same one, and only someone who has the matching secret key can prove that the ID is theirs.

You rarely have to look at it. Slyng shows names and pictures, and handles such as `ines@home.example`. A handle depends on the home where the account lives, so it changes when you move. The DID stays the same, and that is why Slyng uses it for messages, roles, friends and bans.

## Finding the person behind a DID

The ID contains a key and no address. To find a profile, an app needs to know the home. A home answers these questions about the identities it hosts:

| Address on the home             | What it gives                                             |
| ------------------------------- | --------------------------------------------------------- |
| `/.well-known/syr/{did}`        | Where to find the profile, posts and other public things  |
| `/.well-known/did/{did}`        | The DID document, with the current root key and the home  |
| `/api/identity/{did}/rotations` | The list of root keys, if the first one was ever replaced |

Sites that you signed in to remember your home. For everyone else there are **registries**, which are directories from DID to home. You choose whether to be listed: with a local account, open **Settings → Discovery**, add a registry and press **Sync**. The entry is signed with your root key, so a registry can leave you out, but it can't send people to a false address without the signature being wrong. How that works is in [Registry](/specs/registry).

```mermaid
sequenceDiagram
    participant A as App
    participant R as Registry
    participant H as Your home
    A->>R: Where does this DID live?
    R-->>A: At home.example, signed by the root key
    A->>A: Check the signature with the key in the DID
    A->>H: Who is this?
    H-->>A: Profile, and where to find the rest
```

Slyng itself only lists you. It doesn't look other people up in a registry yet.

## Names can be copied, IDs can't

Anyone can call themselves Ines and use the same picture. If it matters, compare the DID, or the handle including the part after the `@`. An ID that you have seen before is the same identity, whatever name it uses today.

## What a DID tells others

- The same DID on two sites means the same person. Sites and bots can find that out by comparing.
- Today, bots see the DIDs of people in the servers they are in.
- Your home answers anyone who asks which sites you approved, and since when. The answer has the sites' names and addresses. It is public because others need the keys in it to check signatures.

The exact format is in [The did:syr method](/specs/did-syr).

If you want two parts of your life kept apart, [use two identities](/identity/trust#when-a-second-identity-is-right).

::: draft
The list of sites and bots that you use could become readable only by you. See [key trees](/identity/key-trees).
:::
