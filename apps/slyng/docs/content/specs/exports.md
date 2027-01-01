---
title: Account exports
description: The format of the account file, how it is signed and checked, and what an import takes from it and leaves out.
status: available
since: '1.0'
order: 23
spec: '0.1'
---

An export is one zip file with everything an identity has published, and usually its locked key. Another Slyng site can make the same account from it, with the same DID. This page is for people who want to read, check or write such files. To make one, see [Exports](/using/exports). To move, see [Moving to another site](/identity/moving).

Since 1.2 a separate program, `slyng-worker`, puts these files together and reads them. Its [source](https://github.com/syr-is/slyng/tree/main/packages/rust/slyng-worker/src) decides wherever this page is unclear.

## What's in the file

| Path               | Content                                                                                                                                                                                                                                                              |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `records/*.json`   | Lists of `posts`, `stories`, `uploads`, `emojis`, `gifs`, `comments`, `reactions` and `follows`                                                                                                                                                                      |
| `profile.json`     | Display name, bio, picture and banner, with the profile's signature                                                                                                                                                                                                  |
| `identity.json`    | The DID, the first public key, the rotation chain and the locked key                                                                                                                                                                                                 |
| `connections.json` | Since 1.4. The bots and websites the person approved, and the signed grants and revocations, which are described in [key trees](/specs/key-trees). Since 1.4.1 also `bot_teams`, the teams they make bots in with their role, and `testing`, the sandboxes they test |
| `assets.json`      | A list of the files, each with `key` and `mime`                                                                                                                                                                                                                      |
| `assets/{key}`     | The files themselves                                                                                                                                                                                                                                                 |
| `manifest.json`    | A list of all the others with their hashes, and the signature                                                                                                                                                                                                        |

It holds what belongs to the identity. Servers, channels, chat messages, direct messages, friends and the keys for encrypted messages belong to the site and aren't in it. Only files that the person uploaded to the site and still uses in a record or the profile are included.

Each entry of a records list looks like this:

```json
{ "local_id": "…", "record": { "created_at": "2026-12-30T10:00:00Z" } }
```

`record` holds the fields as the site stores them.

### The locked key

`identity.json` has the member `aegis` if the site keeps the root key:

```json
{
	"did": "did:syr:z6Mk…",
	"public_key": "z6Mk…",
	"rotation_chain": [],
	"aegis": {
		"salt": "…",
		"nonce": "…",
		"ct": "…",
		"tag": "…",
		"kdf": { "mem": 65536, "it": 3, "par": 1 }
	}
}
```

The key is encrypted with the account's password. The numbers under `kdf` are examples.

::: warning
Whoever has this file can try passwords on it for as long as they like. Keep it somewhere safe, use a strong password, and delete it when you no longer need it.
:::

If the root key is on the person's own device, `aegis` is missing.

## The manifest

```json
{
	"format_version": 2,
	"did": "did:syr:z6Mk…",
	"created_at": "2026-12-30T10:00:00.000Z",
	"rotation_seq": 0,
	"counts": { "posts": 12, "assets": 4 },
	"files": { "records/posts.json": "sha-256 in hex" },
	"signature": {
		"signed_payload_json": "…",
		"signature": "z…",
		"signing_key": "z6Mk…"
	}
}
```

- `files` has every file in the zip except the manifest.
- `counts` has a number for each kind of record, for `assets`, and for `registries`, which is always 0 in Slyng.
- `rotation_seq` is the number of times the root key was replaced.
- `signed_payload_json` is the manifest without `signature`, in canonical form ([RFC 8785](https://www.rfc-editor.org/rfc/rfc8785)). The signature is Ed25519 over that text.
- `signing_key` is the root key at the time of the export.
- The manifest may end in spaces. The worker leaves room for the signature, because it never sees the password. The API adds the signature when the file is downloaded.

In a file of an account with a [new ID](/specs/post-quantum), `identity.json` also has the record as `genesis`, and `signature` has a `pq_signature` over the same text. Both signatures have to be good. If the account had an older ID before, `former_did` names it.

A file from an account whose key is on the person's device has `"unsigned": true` and no `signature`.

## Checking a file

Do all of this before you use anything in it:

1. Work out the public key from the DID. The DID has to be in its one proper spelling.
2. Compute the hash of every file. Refuse the zip if one differs, is missing, or isn't listed.
3. Follow the rotation chain from the first key to the current one.
4. If there is a `signature`, check that `signed_payload_json` equals the manifest in canonical form, that `signing_key` is the current key, and that the signature is good.
5. If there is none, accept the file only if it says `unsigned` and has no locked key.

Sizes that the zip claims can't be trusted, so count while unpacking. Slyng refuses files with more than 200 000 entries, with more than twice the import limit when unpacked, or with a JSON file above 256 MB.

| Result              | Meaning                                                                   |
| ------------------- | ------------------------------------------------------------------------- |
| `signed`            | Undamaged, and signed by the account's key                                |
| `unsigned`          | Undamaged. Nothing shows who made it                                      |
| `legacy-unverified` | An old file with `"version": 1`. Undamaged, and nothing shows who made it |

Slyng still reads version 1 and no longer writes it.

## Importing

**On a new site**, the person uploads the file, waits for the check, and picks a username. The password has to open the locked key, and that key has to be the account's current one. If the root key was replaced after the export, the file is refused. A file without a locked key can't make an account: sign in with the device first, then import it in the settings.

**Into an existing account**, the DID in the file has to be the account's.

In both cases an import:

- sets the owner of every record itself, whatever the file says
- only takes files from the folder `uploads/{did}/`
- works out the type of a file from its name or its first bytes, and ignores the type in the file
- changes links to those files so that they point to the new site
- replaces records with the same `local_id`, so the same file can be imported twice
- leaves out `connections.json`, because what it allows only counts on the site it came from
- skips single records that the database refuses, and goes on

The result says how many records of each kind were stored.

## Limits and times

| What                                    | Limit                                  |
| --------------------------------------- | -------------------------------------- |
| Size of an import                       | 2 GB, unless the site sets another one |
| Exports or imports at once, per person  | 1                                      |
| Time to upload a file                   | 2 hours                                |
| Time to pick a username after the check | 1 hour                                 |
| A finished export is kept for           | 1 day                                  |
| A download link works for               | 10 minutes                             |

Downloading needs the password if the site keeps the root key, and the second factor if there is one. If the password or the key changed after the export was made, a new export is needed. The download link needs no sign-in, so don't pass it on.

## Changes

- **0.1**: first written version. It describes format version 2.
