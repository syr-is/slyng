---
title: Registry
description: How a directory maps an ID to the home where it lives, with entries that only the owner of the identity can sign.
status: available
since: '1.0'
order: 19
---

A registry answers one question: where does this [did:syr](/specs/did-syr) live? Anyone can run one, and an identity can be listed in several or in none. The protocol comes from the [syr project](https://github.com/syr-is/syr), which also has a registry server that you can run.

A registry isn't trusted. The root key signs each entry, so a registry can hide an entry or show an old one, but it can't make one up.

Slyng publishes entries, under **Settings → Discovery**. It doesn't look anything up in a registry yet. Slyng sites learn a home when somebody signs in from it.

## The entry

```json
{
	"did": "did:syr:z6Mk…",
	"provider": "https://home.example",
	"updatedAt": "2026-12-05T08:00:00.000Z",
	"signature": "z…"
}
```

`signature` is made with the root key over the other three members, [in canonical form](/specs#signing-in-all-of-them). `provider` is the origin of the home.

Write `updatedAt` in UTC with exactly three digits for the milliseconds, as above. The text is part of what is signed, so a registry MUST give it back unchanged.

There is one entry for each ID, the latest.

## Requests

All addresses are below the registry's own, such as `https://registry.example/api/v1`.

| Request                              | What it does                                                   |
| ------------------------------------ | -------------------------------------------------------------- |
| `GET /resolve/{did}`                 | Gives the entry                                                |
| `POST /update`                       | Adds or replaces the entry. The body is the entry              |
| `POST /delete`                       | Removes the entry. The body is `did`, `deletedAt`, `signature` |
| `GET /directory/search?q=…&limit=20` | Finds people who agreed to be listed. At most 100 at a time    |
| `POST /directory/upsert`             | Adds or changes what the search shows                          |

The body for the directory has `did`, `provider`, `username`, `displayName`, `listed`, `updatedAt` and `signature`. With `listed` set to `false`, the search leaves the person out. Every signature covers all other members of its body.

`/resolve` answers with the bare entry. The others answer `{ "status": "success" }`, with `data` where there is something to return.

## What a registry checks

```mermaid
flowchart TD
    A["An update arrives"] --> K["Take the root key from the ID"]
    K --> S{"Signature good?"}
    S -->|no| R1["Refuse: INVALID_SIGNATURE"]
    S -->|yes| T{"Newer than<br/>the entry it has?"}
    T -->|no| R2["Refuse: STALE_UPDATE"]
    T -->|yes| OK["Replace the entry"]
```

| Code                | Status | When                                           |
| ------------------- | ------ | ---------------------------------------------- |
| `INVALID_DID`       | 400    | It isn't a `did:syr`                           |
| `INVALID_SIGNATURE` | 400    | The signature doesn't match the root key       |
| `NOT_FOUND`         | 404    | There is no entry                              |
| `STALE_UPDATE`      | 409    | `updatedAt` isn't later than in the stored one |

## Using an answer

Whoever asks MUST check the entry too, and MUST NOT rely on the registry having done it:

1. `did` is the ID that you asked for.
2. The signature is good for the root key.
3. The home in `provider` knows the identity. Fetch its [manifest](/specs/platform-sign-in#the-identity-manifest) to find out.

The home is an address that a stranger chose. Fetch it with the [same care](/specs/platform-sign-in#security) as any other.

## After the root key was replaced

An entry has to be signed by the **current** root key. Slyng sends the list of root keys along with an update, as `rotation_chain`, so that a registry can follow it. syr's registry doesn't read that member. It only knows the key in the ID, and refuses updates from anyone who replaced theirs.

A registry that supports it MUST check the list [as described there](/specs/platform-sign-in#replacing-the-root-key), and SHOULD keep it and return it with the entry, because whoever asks needs it too.

## Security

- **Leaving out and holding back.** A registry can pretend that an identity isn't listed, or show an old home. Asking more than one helps.
- **Old removals.** syr's registry checks the signature on a removal, but not its date. Somebody who has seen an old request can send it again and remove a newer entry. A registry SHOULD refuse a `deletedAt` that isn't later than the entry, and remember it, so that older updates don't come back either.
- **What it reveals.** An entry tells everyone that an identity exists and where it lives. With the directory, that includes the username and display name.
