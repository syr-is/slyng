---
title: The did:syr method
description: How a did:syr ID is made from a key, how software gets from the ID to a DID document and a home, and what makes the answer trustworthy.
status: available
since: '1.0'
order: 18
---

`did:syr` is the kind of ID that every person and bot has. The [syr project](https://github.com/syr-is/syr) defined it, and syr stands for **Self Yield Identity Representation**: you make the representation of yourself, from your own key, and nobody issues it to you. This page describes version 0.1 of the method, with the key replacement that Slyng added.

Any software may create and use these IDs. For the ideas behind them, read [DIDs](/identity/dids).

## Making one

1. Make an Ed25519 key pair. This is the first **root key**.
2. Put the bytes `0xed 0x01` before the 32 bytes of the public key.
3. Write the result as multibase base58btc. It starts with `z6Mk`.
4. The ID is `did:syr:` followed by that text.

```text
did:syr:z6MkrJVnaZkeFzdQyMZu1cgjg7k1pZZ6pvBQ7XJPt4swbTQ2
```

Nothing is registered anywhere. Software MUST refuse an ID whose last part doesn't decode to exactly those 34 bytes.

The ID never changes, not when the identity moves to another home and not when its root key is replaced.

## Finding the document

```mermaid
sequenceDiagram
    participant C as Your software
    participant R as Registry
    participant H as Home
    C->>C: Take the first root key from the ID
    opt Home not known yet
        C->>R: Where does this ID live?
        R-->>C: Home, signed by the root key
        C->>C: Check the signature
    end
    C->>H: Give me the identity manifest
    H-->>C: Addresses of the document and the list of root keys
    C->>H: Fetch both
    C->>C: Check the list, starting at the key in the ID
```

1. Take the first root key out of the ID.
2. Find the home. You may know it already, because the person signed in from there or because it's part of a link. Otherwise ask a [registry](/specs/registry).
3. Fetch `/.well-known/syr/{did}` from the home. That is the [identity manifest](/specs/platform-sign-in#the-identity-manifest), with the addresses of everything else.
4. Fetch `endpoints.rotations`, if it is there, and [check the list](/specs/platform-sign-in#replacing-the-root-key). It leads from the key in the ID to the current root key.
5. Fetch the DID document from `endpoints.did_document`. Its `id` MUST be the ID you asked for, and its key MUST be the one that you found in step 4.

Homes also give the document at `/.well-known/did/{did}`.

::: warning
A DID document isn't signed. Only the key in the ID, the list of root keys and signatures made with those keys prove anything. A home that lies can leave out the latest entry of the list, so software SHOULD remember the longest valid list it has seen, and refuse a shorter one.
:::

## The document

```json
{
	"@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/suites/ed25519-2020/v1"],
	"id": "did:syr:z6Mk…",
	"verificationMethod": [
		{
			"id": "#root",
			"type": "Ed25519VerificationKey2020",
			"controller": "did:syr:z6Mk…",
			"publicKeyMultibase": "z6Mk…"
		}
	],
	"authentication": ["#root"],
	"assertionMethod": ["#root"],
	"service": [
		{
			"id": "#provider",
			"type": "SyrIdentityProvider",
			"serviceEndpoint": "https://home.example"
		}
	]
}
```

- `#root` is the current root key. If it was never replaced, that is the key in the ID.
- `#provider` is the home.
- The content type is `application/did+ld+json`.

## What can change, and who can change it

| Change             | Signed by            | How                                                                          |
| ------------------ | -------------------- | ---------------------------------------------------------------------------- |
| Another home       | The current root key | A new entry in the [registry](/specs/registry), if there was one             |
| Another root key   | The root key before  | [One more entry](/specs/platform-sign-in#replacing-the-root-key) in the list |
| A key for a site   | The current root key | [An approval](/specs/platform-sign-in#2-the-approval)                        |
| Taking the ID away | Nobody               | There is no way to do it, and none to switch an ID off for good              |

## Where implementations differ

- **Replacing the root key** works in Slyng. syr expects the first key for the whole life of an identity, so it doesn't accept signatures from a later one.
- **A lost root key** can't be replaced in either. syr's design documents describe a separate recovery key for that, which isn't built.

## Security

- Whoever has the root key controls the ID. [Where your keys live](/identity/where-keys-live) compares the ways to keep it.
- A home can't take over an identity whose root key it doesn't hold. If it does hold the key, locked with a password, it is trusted not to record that password.
- The same ID everywhere means that people can be recognised everywhere. That is the purpose, and also [the price](/identity/trust#the-price-people-can-connect-the-dots).

## The newer kind of ID

Since Slyng 1.4, new identities have a second root key and an ID that contains a hash instead of a key. [Post-quantum keys](/specs/post-quantum) describes both. Older accounts can [move to one](/roadmap/post-quantum-migration).
