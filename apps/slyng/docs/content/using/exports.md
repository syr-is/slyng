---
title: Exports
description: Download your account as a file, bring it to another Slyng site or update it, and know what the file leaves out.
status: available
since: '1.0'
order: 9
---

An account file is a zip file with your account in it. Use it as a backup, or to move to another site.

## What is in the file

| In the file                    | Not in the file            |
| ------------------------------ | -------------------------- |
| Your identity and profile      | Messages, encrypted or not |
| Posts, stories and comments    | Servers you are in or own  |
| Your own emoji and GIFs        | Your friends list          |
| Files in your library          | Block and ignore lists     |
| Who you follow                 |                            |
| Bots and websites you approved |                            |
| The bot teams you are in       |                            |

For an account with a password, the file also holds your key, locked with that password, and is signed so that changes can be noticed. If you keep your key on your own device, the key isn't in the file, and the file isn't signed.

::: warning
Anyone who has the file can read your posts and files, and can try to guess the password that locks your key. Keep it somewhere private.
:::

## Export your account

1. Open **Settings**, then **Export and import**.
2. Press **Export**. The site prepares the file in the background, and you can close the page.
3. Come back and press **Download**. The file stays ready for one day. **Delete this export** removes it earlier.

The list of bots and websites is there for you to read. They can't act for you on another site until you approve them there.

This works for local accounts. If you sign in with an account from another site, export it there.

## Move to another site

1. On the new site, choose **New account** and then **Already have an identity? Import it**.
2. Upload the file, choose a username for the new site and type the password you had when you made the file.
3. Press **Import & sign in**.

You keep the same DID. Read [Moving to another site](/identity/moving) before you delete the old account, because it explains how other sites learn about your new home.

## Import into the same account

On the **Export and import** page you can also bring in a file from the same account. It adds what is missing and updates what is there. The file may be up to 2 GB unless your host set another limit.

The format is described in the [account exports specification](/specs/exports).
