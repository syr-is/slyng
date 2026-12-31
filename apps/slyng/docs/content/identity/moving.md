---
title: Moving to another home
description: Take your identity from one Slyng site to another, what comes along, what stays behind, and what your old home can still do.
status: available
since: '1.0'
order: 5
---

You can change the site that hosts your identity and keep the same ID. Other sites go on recognising you by that ID, so there you keep your servers, roles, friends and messages. What you had on the old home itself doesn't move, except for what the table below lists.

## Before you start

- You need the password of your current account. The key in the file is locked with it.
- Make sure that the new site lets you register. You may need an invite code.
- Your username may be taken there. You choose a new one while moving.

## Move

1. On your old home, open **Settings → Export and import** and press **Export**. When the file is ready, press **Download** and confirm with your password.
2. On the new site, choose **Local account**, **New account**, then **Already have an identity? Import it**.
3. Upload the file. The site checks its signature and its contents.
4. Pick a username and enter the password **from your old home**.
5. Save the new recovery code. The old one doesn't work here.

Posts and files keep arriving for a while after you are in.

Then sign in to the other sites you use, this time with the address of the new home. That is how they learn about it. If you were listed in a registry, add it again under **Settings → Discovery** on the new home and press **Sync**.

::: warning
The file contains your key, locked with your password. Keep it private. If you change your password, make a new export, because the old file still opens with the old password.
:::

```mermaid
sequenceDiagram
    participant Y as You
    participant O as Old home
    participant N as New home
    participant S as Other sites
    Y->>O: Export
    O-->>Y: File with your content and locked key
    Y->>N: Import the file, enter your password
    N->>N: Check the signature, then open the key
    Y->>S: Sign in with the address of the new home
    Note over S: Same DID, so still you
```

## What comes along

| Comes with you                                       | Stays where it is, for the same DID                     |
| ---------------------------------------------------- | ------------------------------------------------------- |
| Your DID and root key                                | Messages, which belong to the site they were sent on    |
| Profile, posts, stories, emoji, GIFs, files, follows | Memberships, roles and friends on each site             |
| The list of earlier root keys, if any                | Keys that sites use for you. The new home makes its own |
|                                                      | Bots you made, and the keys for encrypted messages      |

To keep using the servers on your **old** site, sign in there with **Sign in via Syr** and the address of your new home. It recognises your DID. [Account exports](/using/exports) has the details of the file.

::: planned 1.4
A file from before your account got its [new ID](/roadmap/post-quantum-migration) can still be imported on another site, and makes an account with the older ID there. On the site where the account moved, import it in the settings: what's in it goes to your new ID. Sites that don't know the new IDs refuse files that have one.
:::

## If your key is on your own device

There is nothing to move but your content. Sign in to the new site with your device first, then import the file under **Settings → Export and import**.

## The old home still has a copy

Moving copies your key. The old home keeps its locked copy until you delete the account there, and it can still use the site keys it made for you.

- **You trust it:** sign in to your old site from the new home once, then delete the old account under **Settings → Security**. While you are signed in from the new home, deleting the old account leaves your servers, friends and messages there alone.
- **You don't trust it:** you can't check whether it really deletes the key. [Replace your root key](/identity/rotation-and-recovery) on the new home. Sites that have seen the new key refuse the old home from then on, so sign in to each of them soon after.
- **It disappeared:** you can only move if you have an export. Make one from time to time, before you need it.
