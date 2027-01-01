---
title: Post-quantum migration
description: How the accounts on a Slyng site move to post-quantum keys and new IDs, what people keep, what they lose, and what an admin has to do.
status: available
since: '1.4'
order: 1
---

Slyng 1.4 can move the accounts of a site to [post-quantum keys](/specs/post-quantum). Each account gets a **new ID**, because an older ID contains the key that has to be replaced. This page is for admins, and for people who want to know what happens to their account.

::: warning
Moving an account can only be undone by restoring a backup. After the first one has moved, the site can't go back to 1.3 either.
:::

## What people notice

Accounts whose key is kept by the site move when the person types their password:

- **At sign-in** it happens by itself, without a question.
- **Someone who is signed in already** gets a request in the app. It shows what stays and what changes before they confirm with their password, and their second step if they have one. **Not now** puts it off for a week. It is also under **Settings → Identity**.

While an export or import is running, the account doesn't move. Their other devices stay signed in and connect again by themselves.

| Stays                                                    | Changes                                                                                                         |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Username, password, recovery code, passkeys, second step | The ID                                                                                                          |
| Servers, roles, friends, messages, files                 | Other sites they signed in to end the connection. They can sign in there again, and that site sees a new person |
| Links to the profile, and mentions in old messages       | Files exported before can't be downloaded from the site any more. Make a new export                             |
| Exports that were saved before can still be imported     | Slyng and syr sites that don't know the new IDs refuse them                                                     |
| Encrypted messages, on a device that was trusted before  | Other devices are approved again with the 20 digits                                                             |

## Who moves how

| Account                          | How it moves                                                                                |
| -------------------------------- | ------------------------------------------------------------------------------------------- |
| Made on this site                | With the password, as above                                                                 |
| New, made after the update       | Gets a new ID from the start                                                                |
| Bot                              | The site moves it, without a signed statement. Its tokens keep working                      |
| Key on a device with Syner       | Not yet. Syner has to learn the new IDs first. The account keeps the older one and works on |
| From another home                | Not here. It's up to that home                                                              |
| Hasn't been here for a long time | Nothing happens until the person comes back. Their password still works then                |

## What an admin does

1. Update to 1.4. Moving starts **off**, and nothing changes for accounts yet.
2. Make a [backup](/hosting/upgrades), and restore it once on another machine. A backup that nobody has restored isn't one yet.
3. Open **Settings → Instance** and find **Identities**. It counts accounts that have moved, that can move, and that can't yet, without naming anyone.
4. Confirm the backup there, and allow moving for **admins only**. Move your own account and look around: servers, friends, direct messages, a call.
5. Allow it for **everyone**.

You can turn it off again at any time. Accounts that have moved stay moved.

## What the site does

It all happens in one database transaction, so that it either works completely or not at all:

1. Open the seed with the password, and [calculate the second key](/specs/post-quantum#made-from-the-same-seed).
2. Make the [record](/specs/post-quantum#the-new-id) and the new ID.
3. Replace the older ID everywhere the site uses it: memberships, messages, friends, roles, bans, the audit log and so on.
4. Sign the [statement](/specs/post-quantum#moving-from-an-older-id) that says where the older ID went, and keep it.
5. End the approvals of other sites.

Something that began just before, such as a message being sent, can still arrive with the older ID. The site corrects those a few seconds later, and looks again during the next hours.

If anything fails, the account stays as it was and the person is signed in as usual. The site tries again next time.

**Not rewritten:** the text of messages, posts that were signed with the older ID, and the addresses of stored files. The site looks the older ID up instead, so they go on working. It also keeps the older ID's list of root keys and its revoked approvals. The entries of the device log are signed, so they still name the older ID. All of it goes when the account is deleted.

## Calls and encrypted messages

These don't wait for anyone's account to move. From 1.4 on, calls and encrypted messages [use both kinds of keys](/specs/post-quantum#calls), and apps from before 1.4 are asked to update. People on the web only have to reload. On desktop and phone they may have to install the new version.

Delete backups from before that day once you no longer need them. They contain conversation keys that were sealed in the old way.

## If something goes wrong

| Problem                                 | What to do                                                                                 |
| --------------------------------------- | ------------------------------------------------------------------------------------------ |
| Moving fails for someone                | Nothing is half done. Look at the site's log, and turn moving off if it happens to several |
| 1.4 has to go back to 1.3               | Only before the first account has moved. After that, restore the backup                    |
| A weakness is found in ML-DSA or ML-KEM | The other key still protects everything as before                                          |

## Later

NIST's [transition report](https://csrc.nist.gov/pubs/ir/8547/final) is the outside limit: algorithms such as Ed25519 and P-256 are to be deprecated after 2030 and disallowed after 2035. Before that, the [keys that sign every day](/specs/post-quantum#keys-that-sign-every-day) have to follow, and older IDs have to end. Neither is scheduled.

A backup key for people who lose their root key isn't scheduled either. The record behind a new ID has room for its fingerprint.
