---
title: Key trees
description: How one root key gives limited powers to other keys, so that the root key can stay out of daily use.
status: available
since: '1.4'
order: 1
spec: '0.1'
---

An identity has one root key. Using it for every message would be tiring and dangerous, so it signs **grants**: statements that let another key do some things, in some places, for some time. A key with a grant can pass on a part of it. Together they form a tree.

```mermaid
flowchart TD
    R["Root key<br/>your home, or your device"]
    A["Key for chat.example<br/>held by the site"]
    B["Key for forum.example<br/>held by the site"]
    D["Your laptop"]
    C["A moderation bot<br/>may remove messages, 30 days"]
    H["Its second process"]
    R --> A
    R --> B
    A --> D
    A --> C
    C --> H
```

Slyng already makes the first level when you [sign in to a site](/specs/platform-sign-in). This specification adds the levels below it, limits, and a way to publish the tree.

::: draft
Slyng has grants **on one site**: the site's key for a person gives grants to that person's devices and to bots, all with a `depth` of 0, and the same site hosts and checks them. These parts are still drafts: a `depth` above 0, grants signed by the root key itself, the tree that a home keeps and publishes, and moving it to another home.
:::

## Grants

```json
{
	"type": "syr.grant/0.1",
	"did": "did:syr:z6Mk…",
	"issuer": "z6Mk…",
	"parent": "sha256-…",
	"key": "z6Mk…",
	"holder": { "kind": "bot", "id": "did:syr:z6Mk…" },
	"host": "https://chat.example",
	"sites": ["https://chat.example"],
	"servers": ["server:books"],
	"abilities": ["messages.send", "reactions.*"],
	"depth": 0,
	"issued_at": "2027-02-01T00:00:00Z",
	"expires_at": "2027-03-03T00:00:00Z",
	"nonce": "Ym90LW5vbmNlLTAwMDAx",
	"signature": "z…"
}
```

| Member                    | Meaning                                                                                                   |
| ------------------------- | --------------------------------------------------------------------------------------------------------- |
| `did`                     | The identity at the top of the tree. The same in every grant of a branch.                                 |
| `issuer`                  | The key that signs this grant: the root key, or the `key` of the parent grant.                            |
| `parent`                  | The ID of the issuer's own grant, or `null` if the issuer is the root key.                                |
| `key`                     | The key that gets the abilities.                                                                          |
| `holder`                  | Who has the private half: a `site` (its origin), a `device`, a `bot` (its DID) or a `person` (their DID). |
| `host`                    | The site that answers questions about this grant. See [Key status](/specs/key-status).                    |
| `sites`                   | Origins where the key may act. `*` means any.                                                             |
| `servers`                 | Optional. If present, only these servers.                                                                 |
| `abilities`               | What it may do. See [Bot grants](/specs/bot-grants) for the list.                                         |
| `depth`                   | How many levels of keys may follow below this one. `0` means it can't pass anything on.                   |
| `issued_at`, `expires_at` | When it starts and ends. `null` means until it is revoked.                                                |
| `nonce`                   | At least 16 random characters.                                                                            |

### Private keys stay where they were made

- Whoever will hold a key MUST make it. Only the public key goes into a grant.
- A private key MUST NOT be sent to another party, not even to the site that hosts the grant.
- The holder SHOULD keep it in the safest place there is, such as a hardware keystore or a non-exportable WebCrypto key.

### Abilities

An ability is words separated by dots, from general to particular. `messages.*` covers `messages.send` and everything else that begins with `messages.`. `*` covers all abilities, apart from two that no pattern covers. `tree.publish` has to be named. `credentials.issue` MUST NOT be in any grant, because [people issue credentials with their root key only](/specs/credentials#issuers-and-their-keys), as the draft on credentials says. Nothing else is a pattern.

## A key can only pass on what it has

A grant with a `parent` MUST fit inside that parent:

1. `depth` is at most the parent's `depth` minus one, and the parent's `depth` is at least one.
2. Every ability is covered by one of the parent's abilities.
3. Every site is in the parent's `sites`, unless those contain `*`.
4. If the parent has `servers`, the child has them too, and each is one of the parent's.
5. It starts at or after the parent's `issued_at`, and before the parent's end.
6. It doesn't end after the parent. `null` is later than any date.
7. Its `host` is the site that holds the parent's key. If the parent's holder isn't a site, it is the parent's `host`.

A verifier MUST refuse a branch where any grant breaks one of these. A branch MUST NOT have more than 6 grants.

Because of rule 7, a site hosts every grant below its own key, and can end each of them. It MUST refuse a key whose grant it hasn't stored. Otherwise someone with a stolen key could pass it on, and name a host of their own that never reports an end.

## The first level

The root key can live at the person's home, whatever software that runs, or on a device with an app such as Syner. Signing with it always needs the person: their password where a site keeps the key encrypted, or an approval on their device.

A site's own key is made by the identity's home, as it is today. Until homes sign grants of this kind, the approval from [sign-in](/specs/platform-sign-in) counts as a first-level grant with:

- `holder` of kind `site`, and `sites` with only its `platform_origin`
- all abilities, a `depth` of 3, and no end. Slyng only gives grants with a `depth` of 0 below it
- the approval's own text and signature as the thing to check, and the SHA-256 of that text as its ID
- the home that the person signed in from as its `host`

One site's key is never accepted on another site. To act on a second site, a bot asks there again. That way it is always clear where something was allowed and where it happened.

## The tree of an identity

::: draft
The home of the root key keeps the whole tree. Other sites keep the branches they took part in. Copies can differ, so a verifier asks the host named in each grant.

A home publishes a signed **head**, so that two people can tell whether they were shown the same tree:

```json
{
	"type": "syr.tree-head/0.1",
	"did": "did:syr:z6Mk…",
	"seq": 42,
	"digest": "sha256-…",
	"updated_at": "2027-02-01T00:00:00Z",
	"signer": "z6Mk…",
	"signature": "z…"
}
```

- `digest` is the SHA-256 of the IDs of all grants and revocations, sorted and joined with newlines.
- `seq` goes up with every change. A home MUST NOT publish two heads with the same `seq`.
- `signer` is the root key, or a key with the ability `tree.publish`.

A site that hosts a grant below the first level SHOULD tell the home about it, and about its end. The home MUST check the grant before it adds it.

### Who may see what

The tree says which sites and bots someone uses, which is nobody else's business.

- Only the person may read their whole tree.
- Anyone who has the ID of a grant may read that grant and the ones above it. IDs can't be guessed. But every signed message names one, so whoever can read a message can read its branch.
- That's why a grant MUST NOT say more than it has to. The `id` of a `device` is random, and its name is only shown to the person. A site SHOULD make one grant for each server, so that a message in one server doesn't show the others.
- The head may be public. The digest doesn't say what is in the tree, though `seq` and `updated_at` show when it changes.

| Request                            | Answer                                                                                                |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `GET {key_tree}`                   | The latest head                                                                                       |
| `GET {key_tree}/branch/{grant id}` | The grant and those above it, their revocations, the rotation chain and a [status](/specs/key-status) |
| `GET {key_tree}/all`               | Everything. Only for the person themselves                                                            |

`key_tree` is a new endpoint in the [identity manifest](/specs/platform-sign-in).
:::

Until that is built, a person sees the grants on a site under **Settings**: bots and websites in **Connections**, devices in **Security**. The branch behind a message is shown to whoever can read the message, as in [Signed actions](/specs/signed-actions#who-signed-this).

## Replacing the root key

A new root key takes over through the rotation chain that syr and Slyng already have. From `rotatedAt` on:

- grants signed by the old root key can't be used for new actions
- actions that a site received before then still verify
- the person approves the sites and bots they want to keep once more

::: draft
Software SHOULD show them as one list. Slyng doesn't have that list yet.
:::

A move to a [new ID](/specs/post-quantum) ends all grants as well. Devices get new ones without being asked, and bots may ask again.

## Moving to another site

::: draft
The DID stays the same. An export contains the tree, and the new home publishes it. Sites learn about the new home the same way they do today. Keys that the old home held stay behind: the new home makes its own, and revokes the old ones when the person asks for it.
:::

## Security

- **A stolen root key** can do anything until it is rotated. That's why it is only used to approve.
- **A stolen key further down** can do what its grant says, until it ends or somebody above it revokes it. Short times and few abilities keep that small.
- **Mixing up statements.** Homes sign arbitrary JSON for sites today. The `type` keeps a post from being read as a grant. A home MUST NOT sign an object whose `type` starts with `slyng.` for a site without checking that it's a grant or action the site may make.
- **Fake branches.** All that a verifier trusts at the start is the DID, which contains the first root key.
- **A replaced root key** still fits the DID. A thief who has it can sign a new branch, name a host of their own, and leave out the rotation. So a verifier MUST remember the longest rotation chain it has seen for a DID, MUST refuse a shorter one, and MUST ask the home it knows for that DID, not only the host in the grant.

## Open questions

- How does a verifier that has never seen a DID find its real home? Until that is solved, such a verifier can be fooled with a root key that was stolen and then replaced.
- Should people who signed in before this approve their site's key again, since they never agreed that it could pass anything on?
- Is a `depth` of 3 below a site enough, or already too much?
- Should the head be sent to a public log, so that a home can't show different trees to different people?

## Coming in 0.2

[Post-quantum keys](/specs/post-quantum#keys-that-sign-every-day) need two additions here, which the schema and test vectors don't have yet: P-256 as a second kind of `key`, and `pq_signature` on grants that the root key signs.

## Changes

- **0.1**: first version.
