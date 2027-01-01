---
title: Key status and verification
description: How a key is ended, what that means for older signatures, and how anyone can check a signature up to the root key.
status: available
since: '1.4'
order: 2
spec: '0.1'
---

A signature only says that some key signed something. To trust it, you want to know whose key it is, whether it was allowed to do that, and whether it still was at the time. This page has the rules. [Key trees](/specs/key-trees) explains grants.

::: draft
Slyng follows these rules **on one site**, for keys that the site hosts itself. It looks in its own database and asks nobody else. Asking other hosts for a status, and serving one to them, are drafts.
:::

## Ending a key

|                          | New actions | What it signed before        |
| ------------------------ | ----------- | ---------------------------- |
| **Expired**              | Refused     | Still verifies               |
| **Revoked, ended**       | Refused     | Still verifies               |
| **Revoked, compromised** | Refused     | Fails from a date you choose |

Ending a key also ends every key below it.

```json
{
	"type": "syr.revocation/0.1",
	"did": "did:syr:z6Mk…",
	"grant": "sha256-…",
	"issuer": "z6Mk…",
	"mode": "compromised",
	"revoked_at": "2027-02-12T00:00:00Z",
	"since": "2027-02-09T00:00:00Z",
	"signature": "z…"
}
```

- `issuer` MUST be a key above the grant, the current root key, or the key itself.
- The key itself MAY only say `ended`. A thief could otherwise use it to wipe out the owner's real history.
- `since` is only for `compromised`, and MUST NOT be later than `revoked_at`. Without it, nothing the key ever signed can be trusted.
- A revocation can't be undone. The person makes a new grant instead.
- A host MUST refuse a revocation whose `revoked_at` is more than 5 minutes away from its own clock, and MUST act on it at once.
- A host MUST also refuse one whose `issuer` had been revoked, replaced or had run out by then. A thief with an old key could otherwise wipe out what came before.
- A verifier can't see whether a `revoked_at` was made up. So it MUST take revocations from the hosts in the branch, and not from whoever shows it a signature.

A person doesn't have to know any of these words. They remove the bot, and its grants are `ended`. A bot's creator who replaces a stolen key can say since when it was misused.

::: draft
An app could also ask the person "This bot did something it shouldn't have", and since when. Slyng doesn't have that question yet.
:::

## Receipts: when it really happened

Someone with an expired key could sign a message and write last week's date in it. So the date in a signature proves nothing by itself. The site that accepts an action adds a receipt:

```json
{
	"type": "syr.receipt/0.1",
	"action": "sha256-…",
	"site": "https://chat.example",
	"site_key": "z6Mk…",
	"received_at": "2027-02-10T12:00:01Z",
	"signature": "z…"
}
```

- `action` is the ID of the [signed action](/specs/signed-actions).
- `site_key` is a key from the site's own DID document, `did:web:chat.example`, served at `/.well-known/did.json`. Retired keys stay listed under `assertionMethod`, so old receipts can be checked. Only keys in use are under `authentication`. A stolen key MUST be removed, and the site signs the receipts it stored with a new one.
- A site MUST write the receipt when it accepts the action, and MUST NOT write one for an action it refused.

A receipt is the word of that site. A dishonest site could put wrong times on things that happened on that site, and nowhere else.

## Asking a host

::: draft
`GET {key_tree}/branch/{grant id}` includes a status, signed by the host:

```json
{
	"type": "syr.status/0.1",
	"grant": "sha256-…",
	"state": "active",
	"host": "https://chat.example",
	"host_key": "z6Mk…",
	"checked_at": "2027-02-10T12:00:00Z",
	"valid_until": "2027-02-10T12:05:00Z",
	"signature": "z…"
}
```

`state` is `active`, `expired`, `revoked` or `unknown`. `valid_until` MUST be at most 5 minutes after `checked_at`. `host_key` MUST be under `authentication` in the DID document of `host`, which MUST be the host in the grant. If the root key that signed the first level was replaced, the state is `revoked`.

- **To accept an action**, a site MUST know that no grant in the branch was revoked. For grants it hosts, it looks in its own database. For the others it needs a status that is still valid. If a host doesn't answer, it MUST refuse the action.
- **To show who signed something**, a status up to an hour old is good enough, and a missing one is shown as such.

There is one exception, because a home going down shouldn't silence everybody: for the first-level grant of its own key, a site MAY go on for up to 24 hours after the last good status. The person can still revoke that key on the site itself.

### Who does the asking

Asking a host tells it that somebody is looking at something. So apps MUST NOT ask hosts themselves. The reader's own site asks for them and remembers the answer for a while.

That site gets addresses out of grants that strangers wrote, so it MUST:

- only follow `https`, and refuse private and local addresses, also after a redirect
- connect to the very address it checked, so that a name can't point somewhere else a moment later
- only use the endpoint that the host's own manifest names, on the same origin
- limit time (5 seconds), size (256 KB) and the number of hosts for one check (6)
  :::

## Checking a signature

You need the action, its grants from the key up to the root, the rotation chain, the revocations and, unless the action is arriving right now, the receipt. Do these in order, and stop at the first that fails:

```mermaid
flowchart TD
    A["Action, grants, receipt"] --> B{"Statements belong together?<br/>Time, branch and root right?<br/>Action allowed?"}
    B -->|no| X["invalid"]
    B -->|yes| C{"Revoked by then?"}
    C -->|yes| R["revoked"]
    C -->|no| D{"Expired by then?"}
    D -->|yes| X
    D -->|no| E{"Every host answered?"}
    E -->|no| U["verified_up_to"]
    E -->|yes| F{"Has a key<br/>run out since?"}
    F -->|yes| O["expired"]
    F -->|no| V["verified"]
```

1. **Belongs together.** Every statement has the `type` and members of its [schema](/schemas/key-trees.json). The action's `did`, `key` and `grant` match the first grant, and the action's signature is good.
2. **Time.** With a receipt, check that it's for this action and site and signed by one of the site's keys. The time is its `received_at`. Without one, the time is now. The action's `issued_at` MUST be within 5 minutes of that time.
3. **The branch.** Each grant names its parent and issuer correctly, [fits inside the parent](/specs/key-trees#a-key-can-only-pass-on-what-it-has), and has a good signature.
4. **The root.** The last grant has no parent and is signed by a key from the verified rotation chain, which hadn't been replaced at that time. The one exception is [a bot's own key](/specs/bot-grants#a-key-for-the-bot-itself).
5. **Allowed.** The first grant covers the ability, the site and the server.
6. **Not revoked.** No grant in the branch had a valid revocation in effect at that time. For an action that is arriving right now, any valid revocation counts.
7. **Not expired.** Every grant in the branch had started, give or take 5 minutes, and none had run out at that time.
8. **Everyone answered.** A site that hosts the whole branch has nobody to ask. Otherwise, go from the key up to the root. If a host didn't answer, name the last one that did, or `null` if there was none.

| Result           | Meaning                                                            | Shown to people as                                     |
| ---------------- | ------------------------------------------------------------------ | ------------------------------------------------------ |
| `verified`       | Everything is known and in order                                   | Verified                                               |
| `expired`        | In order when it was signed. A key has run out since               | Valid when signed                                      |
| `verified_up_to` | Nothing wrong was found, but nothing above `host` could be checked | Verified up to _host_, or "Not checked yet" for `null` |
| `revoked`        | A key had been revoked by then                                     | Revoked                                                |
| `invalid`        | Something doesn't add up, with a `reason`                          | Not valid                                              |

Software MUST NOT show `verified_up_to` the same way as `verified`.

The reasons are `bad_format`, `bad_chain`, `bad_signature`, `bad_receipt`, `bad_rotation`, `no_receipt`, `wrong_time`, `not_the_root`, `root_replaced`, `too_deep`, `too_many_abilities`, `too_many_sites`, `too_many_servers`, `issued_outside_parent`, `outlives_parent`, `wrong_host`, `not_started`, `ability_missing`, `wrong_site`, `wrong_server` and `expired`.

## Test vectors

[key-trees.json](/vectors/key-trees.json) has a case for most of these, with everything needed to check it: valid ones, stolen and revoked keys, a replaced root key, bots that ask for too much, and changed messages. The [code that made them](https://github.com/syr-is/slyng/tree/main/apps/slyng/docs/vectors) is a small verifier that follows the steps above.

## Security

- **Hiding a revocation.** A dishonest host can stay silent, or claim that a revoked key is active. A site always knows about the grants it hosts, and the person can revoke higher up, at a host they trust.
- **A verifier that skips step 8** would let an attacker hide a revocation by taking a host offline.
- **A proof from a stranger** can leave out a revocation or a rotation, and can list made-up keys for receipts. Only the action, the grants and the receipt may be taken from it. The checker MUST get everything else from the hosts and DID documents itself.
- **Copies of an action.** See the rule about nonces in [Signed actions](/specs/signed-actions).

## Open questions

- Is 24 hours without a home right? Shorter is safer, longer survives bigger outages.
- Should sites exchange receipts, so that one site can't quietly change its own history?

## Changes

- **0.1**: first version.
