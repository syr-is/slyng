---
title: Sign-in between sites
description: The exchange in which an identity's home approves another site, what the site must check before it believes it, and how root keys are replaced.
status: available
since: '1.0'
order: 20
---

A person has an account at a **home** and wants to use another **site**. The home asks the person, has their root key sign an approval for a key made for that site, and gives the site a token. The person's side of it is in [Signing in to a site](/identity/sign-in).

This describes what Slyng 1.3 does, as home and as site. syr uses the same endpoints, and any other software can take either side. The proof in the token answer came with Slyng 1.2, and syr doesn't send it yet.

```mermaid
sequenceDiagram
    participant P as Person
    participant S as Site
    participant H as Home
    P->>S: My home is home.example
    S->>H: GET /.well-known/syr
    S-->>P: Go to the consent page
    P->>H: Approve with password or device
    H-->>P: Back to the site, with a code
    P->>S: code, delegation_id, state
    S->>H: Exchange the code
    H-->>S: Token, DID, site key, proof
    S->>S: Check the proof
    S->>H: Sign this challenge
    H-->>S: Signature
    S-->>P: Signed in
```

## Finding the home

`GET /.well-known/syr` on the home gives its manifest. The path and `"name": "syr"` name the protocol, so every home uses them, whatever software it runs. The addresses for sign-in are under `platform`:

```json
{
	"name": "syr",
	"public_url": "https://home.example",
	"identity_manifest_template": "https://home.example/.well-known/syr/{did}",
	"platform": {
		"consent": "https://home.example/auth/platform-consent",
		"token": "https://home.example/api/platform/token",
		"sign": "https://home.example/api/platform/sign",
		"challenge": "https://home.example/api/platform/challenge",
		"delegations": "https://home.example/api/platform/delegations",
		"revoke": "https://home.example/api/platform/revoke"
	}
}
```

Other members are left out here. A site MUST use the addresses from the manifest, and MUST NOT guess them.

### The identity manifest

`GET /.well-known/syr/{did}` with `Accept: application/json` describes one identity. A browser is sent to the profile page instead.

```json
{
	"version": 1,
	"did": "did:syr:z6Mk…",
	"provider": "https://home.example",
	"endpoints": {
		"profile": "https://home.example/api/public/profile/did%3Asyr%3Az6Mk…",
		"did_document": "https://home.example/api/identity/did%3Asyr%3Az6Mk…/document",
		"rotations": "https://home.example/api/identity/did%3Asyr%3Az6Mk…/rotations"
	},
	"web_profile": "https://home.example/u/did%3Asyr%3Az6Mk…"
}
```

`endpoints` also has addresses for posts, stories, uploads, emoji, GIFs, follows, comments, reactions and a hash that changes with the public content.

## 1. Asking the person

The site sends the browser to `platform.consent` with these query parameters:

| Parameter         | Meaning                                                                          |
| ----------------- | -------------------------------------------------------------------------------- |
| `platform_origin` | The origin of the site, such as `https://chat.example`                           |
| `platform_name`   | A name to show                                                                   |
| `callback_url`    | Where to return. It MUST be on `platform_origin`                                 |
| `scopes`          | Separated by commas. Slyng asks for `identity:read,profile:read`                 |
| `state`           | Made by the site and returned unchanged, to connect the answer with the question |

The scopes are shown to the person. They aren't part of the signed approval, and a Slyng home doesn't limit the token by them.

As a site, Slyng signs its `state` and accepts it once, for 10 minutes. Its `callback_url` is always `/api/auth/callback` without parameters, because the home compares it letter by letter.

## 2. The approval

If the person agrees, the home makes an Ed25519 key pair for the site. The root key signs this statement:

```json
{
	"did": "did:syr:z6Mk…",
	"delegate": "z6Mk…",
	"scope": "platform",
	"platform_origin": "https://chat.example",
	"platform_name": "Slyng",
	"createdAt": "2026-12-01T12:00:00.000Z"
}
```

- `delegate` is the public half of the new key, as multibase base58btc with the prefix `0xed 0x01`.
- The signature is Ed25519 over the statement in canonical form ([RFC 8785](https://www.rfc-editor.org/rfc/rfc8785)), as multibase base58btc.
- The home keeps the private half, encrypted with a secret of the server.
- If there is already an approval for this origin that wasn't revoked, the home uses it again.

With a password account, the password opens the root key on the home. If the key is on a device, the home shows a `syr://delegate` link and a QR code. The device fetches the statement, signs it, and sends the signature to the home, which checks it against the current root key.

The browser returns to `callback_url` with `code`, `delegation_id` and `state`. If the person refused, it has `error=consent_denied` and `state`.

## 3. The token

The site sends this to `platform.token`:

```json
{
	"code": "…",
	"delegation_id": "…",
	"callback_url": "https://chat.example/api/auth/callback",
	"platform_origin": "https://chat.example"
}
```

`code` works once, and only with the same `callback_url` and `platform_origin`. The whole request has to finish within 10 minutes by default.

```json
{
	"access_token": "…",
	"token_type": "Bearer",
	"expires_in": 86400,
	"did": "did:syr:z6Mk…",
	"delegate_public_key": "z6Mk…",
	"scopes": ["identity:read", "profile:read"],
	"proof": {
		"statement": "{\"createdAt\":\"2026-12-01T12:00:00.000Z\",\"delegate\":\"z6Mk…\"}",
		"signature": "z…",
		"rotations": []
	}
}
```

`proof.statement` is the exact text that was signed, shortened here. `rotations` is the list described [below](#replacing-the-root-key), empty if the first root key is still in use.

## 4. What the site checks

Anyone can run a home, so the answer is a claim until it is proved. A site MUST check all of these:

1. `did` is a valid `did:syr`.
2. `proof.statement` is in canonical form. Its `did` and `delegate` are those of the answer, its `platform_origin` is the site itself, and its `scope` is `platform`.
3. The rotation list is valid for the DID, and leads to the current root key.
4. `proof.signature` is a good signature by that root key.
5. The list continues what the site knew. If it has seen root keys for this DID before, they are the same ones in the same order, with nothing missing.
6. The home has the private half of `delegate`. The site makes a new random text and has it signed:

```json
{
	"did": "did:syr:z6Mk…",
	"platform_origin": "https://chat.example",
	"challenge": "slyng-sign-in:4f0c…"
}
```

This goes to `platform.challenge` with `Authorization: Bearer <access_token>`. The answer has a `signature` over the text, which is checked with `delegate`. Without this step, anybody with an old copy of an approval could use it.

If all is well, Slyng remembers the root keys, and starts a session that ends with the token.

### Homes that send no proof

Slyng accepts an answer without `proof` only if

- it doesn't know the DID, or knows it from this same home, **and**
- the DID isn't a local account, and has never been proved here.

Otherwise it answers with status 403. When somebody who was accepted in this way later brings a proof, their earlier sessions on the site are ended.

::: note
For a DID that the site has never seen, a home without proofs could claim to host somebody it doesn't. New software SHOULD always send the proof.
:::

## Using the key

`platform.sign` takes `{ "payload": { … } }` with the token, puts the payload in canonical form and signs it with the site's key. The answer has `signature`, `delegate_public_key`, `did` and `signed_at`.

The home signs whatever object the site sends. So a signature by a site's key means "this site said so for the person", and a verifier has to look at the origin in the approval.

`GET {delegations}?did=…` lists the approvals of an identity: keys, origins, names, and when they were made and revoked. It is public, so that others can check signatures. It also shows which sites the person uses.

## Ending it

The person revokes an approval at their home. `platform.sign` and `platform.challenge` check this on every call and refuse from then on with status 401.

The site isn't notified. A Slyng session that is already open goes on until its token would have run out, 24 hours by default. Approvals have no end date of their own.

## Replacing the root key

A new root key is announced by the one before it:

```json
{
	"did": "did:syr:z6Mk…",
	"seq": 1,
	"prevRoot": "z6Mk…",
	"newRoot": "z6Mk…",
	"rotatedAt": "2026-12-05T08:00:00+00:00",
	"signature": "z…"
}
```

The signature covers everything except `signature`, in canonical form, and is made with the key in `prevRoot`. The DID never changes. `endpoints.rotations` gives the whole list as `data.chain`.

A list is valid if, for each entry in order:

- `seq` counts up from 1 without gaps
- `did` is the identity that is being checked
- `prevRoot` is the key in the DID for the first entry, and the `newRoot` before it for the others
- the signature is good for `prevRoot`
- `rotatedAt` isn't earlier than in the entry before

The current root key is the last `newRoot`, or the key in the DID if the list is empty. If a list is there and isn't valid, software MUST refuse it, and MUST NOT go back to the key in the DID.

When a Slyng home replaces a key that it holds, it signs the active approvals again with the new one. The statements stay the same and get new signatures. An approval that is only signed by a replaced root key doesn't pass check 4. If the root key is on a device, the person approves each site again.

## Errors

Homes answer with `{ "error": "…", "error_description": "…" }` in these cases. A token that is missing, out of date or revoked gets status 401 in a different form.

| Code                                  | Status | When                                                                 |
| ------------------------------------- | ------ | -------------------------------------------------------------------- |
| `invalid_code`                        | 400    | The code is wrong, used or too old, or the origin or address differs |
| `unknown_did`                         | 404    | The identity isn't on this home                                      |
| `sign_failed`                         | 400    | The home couldn't sign                                               |
| `forbidden`                           | 403    | The token is for another identity or site                            |
| `challenge_expired`                   | 410    | The device answered too late                                         |
| `invalid_signature`, `mismatched_did` | 403    | The device signed with another key, or for another identity          |

## Security

- **Mixing up sites.** The approval contains the origin, so a site can't pass it on to another one.
- **A dishonest home** can sign in as the people whose keys it holds, and nobody else, as long as the site demands proof.
- **A returned code** ends up at `callback_url`. A home MUST make sure that this address belongs to the origin shown to the person.
- **Old keys.** Whoever has a replaced root key can write a different continuation. Check 5 catches that on sites that have seen the real one.
- **Addresses from strangers.** The manifest is written by the home. A site SHOULD limit time and size when it follows its addresses, and refuse private networks.

::: draft
A home that signs [grants](/specs/key-trees) itself could replace this approval by a grant with limits and an end date, and make the list of approvals private.
:::
