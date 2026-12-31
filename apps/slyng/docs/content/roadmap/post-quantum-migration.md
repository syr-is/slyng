---
title: Post-quantum migration
description: How existing accounts, sites and apps move to post-quantum keys step by step, what people notice, and how to go back if a step fails.
status: planned
since: '1.4'
order: 1
---

This is the plan for moving a running site and its people to [post-quantum keys](/specs/post-quantum). It is written for sites with real accounts, such as app.slyng.gg.

## What must stay true

- Nobody loses their account, ID, servers, friends or messages.
- Nobody gets a new recovery code or has to save anything again.
- Old and new sites, apps and homes work together during the whole move.
- No step switches something on before the step that lets others understand it has shipped.
- The app never says that something is protected when it isn't.

## Overview

```mermaid
flowchart TD
    A["0. Count and back up"] --> B["1. Everyone learns to read the new keys"]
    B --> C["2. Calls and encrypted messages"]
    B --> D["3. Existing accounts get a second key"]
    D --> E["4. New accounts get the new IDs"]
    D --> F["5. The old way ends"]
    C --> F
    E --> F
    D --> G["Then: recovery with a backup key"]
```

| Step | What changes                                  | What people notice                     | Can it be undone?                          |
| ---- | --------------------------------------------- | -------------------------------------- | ------------------------------------------ |
| 0    | Nothing                                       | Nothing                                | Not needed                                 |
| 1    | Sites, homes and apps understand the new keys | An app update                          | Yes, install the old version, until step 3 |
| 2    | New calls and conversations use both kinds    | A mark that says it is protected       | Yes, a setting turns it off for new keys   |
| 3    | Accounts get a second root key                | Nothing, or one request for a password | New upgrades can stop. Finished ones stay  |
| 4    | New accounts get another kind of ID           | Nothing                                | For new accounts. IDs already given stay   |
| 5    | Sites refuse the old way alone                | Old apps ask for an update             | Yes, per site, by moving the date          |

## Step 0: count and back up

1. Make a [backup](/hosting/upgrades) and restore it once on another machine. A backup that nobody has restored isn't one yet.
2. Add a page for admins that counts, without naming anyone:
   - accounts whose key is held here, locked with a password
   - accounts whose key is on a device
   - people who sign in from another home, by the software of that home
   - bots
   - encrypted conversations, and devices by app version
3. Test the whole move on a copy of the database.

**Go on when** the restore worked and the numbers are known.

## Step 1: learn to read

A release that understands everything and writes nothing new:

- check second root keys, stamps and the new IDs
- find every place that takes the key out of the DID, because the new IDs don't contain it
- receive calls and conversation keys sealed in the new way
- store and publish the new statements
- sign with both keys for an account that has a second one, though it doesn't give one to anybody yet

The last two make this the release that a site can safely go back to later. This has to happen in Slyng, in syr, in Syner and in the registry. The changes in syr are a pull request of their own.

Test vectors come first, made with one library and checked with another. The derived key in particular can never change after the first account uses it.

**Go on when** the release has run for two weeks without new errors, and most apps in use have it.

## Step 2: calls and encrypted messages

This comes before accounts, because recordings made today are the only damage that can't be repaired later. It doesn't need the second root key.

1. Turn it on for calls. Each call has new keys, so nothing has to be moved.
2. Turn it on for encrypted messages. Devices announce their keys when the app opens, and conversations switch once every device of both people has done it.
3. Devices seal their older conversation keys again, and the server deletes the old copies.
4. Delete backups from before that day once you no longer need them. They contain the old copies.

An unused old device holds a conversation back. The app names it and offers to remove it.

**Go on when** calls between new apps, between old apps and between both work, and sound and video start as fast as before.

## Step 3: existing accounts

The second key is [calculated from the seed](/specs/post-quantum#made-from-the-same-seed) that the account already has. What it takes depends on who can open the seed:

| Account                          | How it gets the second key                                                                         |
| -------------------------------- | -------------------------------------------------------------------------------------------------- |
| Key held by a Slyng site         | When the person next types their password: at sign-in, or in a request in the app                  |
| Key on a device with Syner       | Syner is updated, shows what it is about to sign, and asks for one approval                        |
| Home is a syr site               | The same as in Slyng, once that site runs a version that can do it                                 |
| Home is other software           | When that software supports it. Until then the person signs in as today                            |
| Signed in all the time           | After a while the app asks: "Enter your password to finish a security upgrade." It can be put off  |
| Replaced their root key before   | The same. The second key belongs to the current root key                                           |
| Bot from before 1.4              | Its site has thrown away the private key. The developer makes a new one on the page for developers |
| Hasn't been here for a long time | Nothing happens until they come back. See below                                                    |

What the home does, in one step that either works completely or not at all:

1. Open the seed with the password, and calculate the second key.
2. Make the statement, sign it with both keys, and check it again as a stranger would.
3. Sign the active approvals of sites and the registry entry with the second key too.
4. Store it all, and forget the seed and both private keys.
5. Ask the registries for stamps. If one can't be reached, try again later. That doesn't hold up the person.
6. Write it to the person's security history, and tell them.

A failure MUST NOT stop anyone from signing in. The account stays as it was, and the home tries again next time.

**Other sites** learn about it in two ways: at the next sign-in, and by asking the homes of the people they know, slowly and in the background. The second way matters for people who are always signed in.

Begin with the accounts of the people who run the site, then 5% of accounts, then everyone.

**Go on when** nine in ten accounts that were active in the last 90 days have a second key.

### People who come back late

Their account isn't locked and isn't deleted.

- **At their home**, the password still proves who they are, because a quantum computer doesn't help against it. They sign in and get the second key then, even years later.
- **On sites that know them**, the upgrade is believed if it comes from the home that the site had on record.
- **On sites that have never seen them**, after the cutoff, it isn't believed without a stamp. They can still use a new identity there.

If the key was only on a device and the person never updated the app, there is no home that knows a password. After the cutoff only sites that already know their home still believe them.

## Step 4: new accounts

New accounts already get a second key when they are made, from step 3 on. In this step they also get an [ID that contains a hash](/specs/post-quantum#ids-for-new-identities).

It waits because older software refuses such an ID. Somebody with one couldn't sign in on a site that hasn't been updated.

**Go on when** the homes and sites that people here use understand the new IDs, according to the count from step 0. An admin can turn it on earlier for a site that stands alone.

## Step 5: the old way ends

Each site does this for itself, in this order:

1. Refuse calls and conversation keys sealed in the old way. Older apps show that they need an update.
2. Move the [keys that sign every day](/specs/post-quantum#keys-that-sign-every-day).
3. Set the cutoff, and tell people at least six months before.

There is no date yet. NIST's [transition report](https://csrc.nist.gov/pubs/ir/8547/final) is the outside limit we plan by: algorithms such as Ed25519 and P-256 are to be deprecated after 2030 and disallowed after 2035. The cutoff should come well before the first, because stamps are only worth something if they are older than the danger.

## If something goes wrong

| Problem                                 | What to do                                                                                         |
| --------------------------------------- | -------------------------------------------------------------------------------------------------- |
| A release has to go back                | Until step 3, any version will do. From step 3 on, go back no further than the release from step 1 |
| Upgrades fail                           | Turn step 3 off. Nobody is half-way, since each one is all or nothing                              |
| Calls don't connect, or take long       | Turn the new way off for calls. The next call uses the old one, and shows it                       |
| A weakness is found in ML-DSA or ML-KEM | The old keys still protect everything as today. Add another algorithm in the same way              |
| A weakness is found in a library        | Update it. Private keys may have to be replaced, depending on the mistake                          |
| Quantum computers arrive before step 5  | Set the cutoff at once. Accounts with a second key are safe on sites that have seen it             |

::: warning
From step 3 on, a home MUST NOT go back to a release from before step 1. It would send only the old signature, and every updated site that has seen the second key would refuse the sign-in. From step 4 on, it couldn't read the new IDs either.
:::

## Then: recovery

A backup key for people who lose their root key is the next piece of work, with its own specification. It fits in after step 3: a backup key can be of both kinds from the start, and [the record behind a new ID](/specs/post-quantum#ids-for-new-identities) has room for its fingerprint. Older IDs will add one with a signed statement.

If it is ready before step 4, new accounts get the backup key and the new ID together. That would be the better order.

## Not decided yet

- Which registries give stamps, and who runs them.
- Whether the request for a password may become impossible to put off, and after how long.
- Whether nine in ten is the right mark for step 3. It is a guess until step 0 has numbers.
