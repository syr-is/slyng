---
title: Signing in to a site
description: How to use one identity on several Slyng sites, what you approve when you do, and how to take an approval back.
status: available
since: '1.0'
order: 4
---

You need only one account. If you have an identity on a syr, on a Slyng site, or at another home that follows the [specifications](/specs/platform-sign-in), you can use it on every Slyng site.

## Sign in with an identity from elsewhere

1. Open the site and choose **Sign in via Syr**.
2. Enter the address of your home, such as `home.example`. It can be a syr, a Slyng site, or any other compatible home.
3. You land on your home. Sign in there if you aren't already.
4. Read who is asking, and approve with your password, or on your device if your key is there.
5. You return to the site, signed in.

::: warning
Look at the address bar before you type your password. It must be your own home. A site that you want to join never needs the password of another one.
:::

## What the site gets

- your DID, and with it your public profile
- a key that is only for this site, and stays at your home
- permission to ask your home for signatures with that key

It doesn't get your password or your root key, and it can't use its key on another site.

The approval screen lists what the site asked for, such as reading your profile. In 1.3 this list tells you the site's intention. The signed approval names you, the site and the key, and doesn't contain the list.

## How the site checks that it is you

Anyone can run a home, so a site shouldn't believe one on its word. Since Slyng 1.2, a site checks three things:

1. The approval was signed by the root key that belongs to the DID, or by its rightful successor.
2. The approval is for this site and this key.
3. The home really has the key right now. It has to sign a random text that the site made up a moment ago.

A home that lies about any of these gets "That server couldn't prove this account is yours".

::: note
Homes with older software don't send the approval along, and syr doesn't yet either. A Slyng site then accepts a DID that it has never seen, or one that has always come from that same home. It refuses such a home for people it already knows from somewhere else, for its own local accounts, and for anyone who has proved their identity there before.
:::

## How long it lasts

If you have a local account, you stay signed in for 30 days. With an identity from elsewhere it is 24 hours, unless your home is set up differently, and then you sign in again. The site keeps its key, so your home shows the same approval as before.

## Take an approval back

On your home, open **Settings → Connections**. It shows each site, since when, and a **Revoke** button.

From that moment your home refuses to sign anything for that site. The site isn't told, so a session that is already open there goes on until it runs out, which is at most a day by default. If you still have access, sign out there too.

Revoking doesn't delete anything. Your messages stay on the site, and if you sign in again you are the same member as before.

For developers, the full exchange is in [Sign-in between sites](/specs/platform-sign-in).
