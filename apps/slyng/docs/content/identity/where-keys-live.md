---
title: Where your keys live
description: The difference between a password account and a key on your own device, who could misuse each, and what your home stores.
status: available
since: '1.0'
order: 3
---

Whoever has your root key is you, as far as other sites can tell. So it matters where it is. There are two choices, and most people are fine with the first.

## A password account

You make a **local account** on a Slyng site with a username and a password. The site creates your root key, locks it with your password and stores only the locked copy. syr calls this Aegis.

- When you sign in or approve another site, the server opens the key for a moment with the password that you typed, signs, and wipes it from memory.
- Somebody who steals the database has a locked key and has to guess your password. The lock is made slow on purpose, but a weak password can still be guessed.
- Nobody can reset your password for you, including the people who run the site. Your [recovery code](/identity/rotation-and-recovery) can.

::: warning
You trust the people who run your home. Your password passes through their server, so a dishonest operator could change the software to record it, and then use your key. Choose a home run by people you trust, or run [your own](/hosting).
:::

## A key on your own device

With **Syner**, an app from the syr project, the root key is made on your computer or phone. It is saved as a Sigil file, locked with a passphrase. Your home never has it.

To sign in to a Slyng site this way, choose **Local account**, then **Hold your own key? Sign in with your device**. Enter your DID and scan the code with Syner. The site becomes your home and gets a key that it may use for itself.

```mermaid
sequenceDiagram
    participant Y as You
    participant S as Slyng site
    participant D as Syner on your device
    Y->>S: Sign in with your device
    S-->>Y: A code to scan
    Y->>D: Scan it, unlock the key
    D->>S: The request, signed with your root key
    S->>S: Check it against your DID
    S-->>Y: Signed in
```

What is different:

- No password is stored, so there is none to change, and Slyng can't give you a recovery code. If you lose the file or its passphrase, the identity is gone. Keep a copy.
- Each new site needs an approval on the device.
- An export of your account isn't signed and doesn't contain the key.

## The other keys

The root key only approves. Everyday work is done by others:

| Key              | Who holds it                                         | What it does                                                         |
| ---------------- | ---------------------------------------------------- | -------------------------------------------------------------------- |
| **Root key**     | Your home, locked with your password, or your device | Approves sites, replaces itself, signs exports and registry entries  |
| **Site key**     | Your home, one for each site you approved            | Proves to that site that it is you, and signs your posts and profile |
| **Message keys** | Each of your browsers and apps                       | [Encrypted direct messages](/using/encrypted-messages)               |

Your home keeps the site keys locked with a secret of the server, since they are needed while you aren't there. The people who run it could therefore sign with them. A site key made for one site isn't accepted by another.

Message keys have nothing to do with your password. Getting your account back with a recovery code doesn't bring back old encrypted messages.

## Bots

A bot has a DID like anyone else, but no usable root key: Slyng throws the secret half away when the bot is made. The bot signs in with a token. That's why a bot can't move to another site.

## The key that signs your messages

Each browser and app where you are signed in has a key of its own, made on that device. Not even Slyng can read it out. It signs what you write there and ends when you sign out. [Signed actions](/specs/signed-actions) has the details.
