---
title: Teams
description: Make bots together with other people, decide what each of them may do, and keep the live bot safe when someone leaves.
status: available
since: '1.4'
order: 15
---

A team owns bots together. Nobody has to share a password or a token, and you can see who changed what. If you make bots alone, you don't need one. Teams need Slyng 1.4.1 or newer on your site.

## Start a team

1. Open `/developers`, choose **Make a team** and give it a name.
2. Open the team and invite people by their username. They are in it once they accept on their own `/developers` page.
3. Make a new bot in the team, or open a bot of yours and move it there.

You can be in 10 teams. A team can have 50 people and 25 bots.

## Roles

| Role      | What they can do                                                                                                   |
| --------- | ------------------------------------------------------------------------------------------------------------------ |
| Viewer    | See the settings and the status of the bots, without any secret                                                    |
| Developer | Also make and change [sandboxes](/bots/sandboxes), and propose to copy one to Production                           |
| Admin     | Also change Production, its tokens and keys, approve proposals, add bots, and invite viewers and developers        |
| Owner     | Also invite admins and owners, move and delete bots, rename the team and delete it. A team can have several owners |

You can limit someone to some of the bots. They don't see the others. An admin who is limited like that can only invite, change and remove people who have no bots beyond theirs. Owners always have all of them.

Slyng asks for your own password, or your second factor if you have one, before you make or replace a token, key or secret of Production, delete or move a bot, delete the team, or make someone an admin or owner, or give an admin more bots. If your account has no password, you need to have signed in within the last 10 minutes.

Revoking a token never asks, so that you can do it quickly.

## Tokens and keys

The site shows a token, key or secret once, to the person who made it. Everyone else in the team only sees its name, who made it and when it was last used.

To replace a token, open **Tokens** and press **Replace**. The old one can go on working for an hour, a day or a week, so you can change your program without an outage.

## When someone leaves

You can leave a team yourself, and admins and owners can remove people. Their access ends at once, also in pages that they have open. Then:

- Tokens, keys and secrets that they made for sandboxes are revoked.
- Those that they made for Production go on working, so that the bot doesn't stop. They are marked with **Replace now** for the admins, because that person may have a copy.

The last owner can't leave. Make somebody else an owner first, or delete the team. A team that still has bots can't be deleted.

## What others see

People who add a bot of the team see the team's name as its maker. They don't see who is in it, unless an owner turns that on under **Settings**.

**Activity** lists what people did with the bots and the team. It never contains a secret.
