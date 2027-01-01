---
title: Encrypted messages
description: Turn on end-to-end encryption in a direct message, approve your devices, compare codes, and know what the host still sees.
status: available
since: '1.1'
order: 4
---

In an encrypted conversation, only your devices and the other person's can read what you write. The site stores and passes on messages it can't open.

Encryption is off until you turn it on, and it works between two people. Groups, server channels and conversations with bots can't be encrypted.

## Turn it on

1. Open the conversation and press **Not encrypted** at the top.
2. Read the note and press **Turn on encryption**.

This works once the other person has accepted your message request and has opened Slyng on a device that can encrypt. You can't turn encryption off again in that conversation. Messages from before stay unencrypted.

## Approve a new device

The keys live on your devices, so signing in on a new one isn't enough to read your messages. One of your other devices has to approve it.

1. On the new device, choose **Ask my other devices**.
2. On a device that already works, open **Settings**, then **Security**, and press **Review**.
3. Compare the code on both screens. If it is the same, press **The codes match, approve**.

If you no longer have another device, choose **I can't use another device** and start over. You lose your old encrypted messages, and the people you write to see that your security code changed.

::: warning
If you lose all your devices, nobody can bring your encrypted messages back. Your password and recovery code can't do it, and neither can the host. Approve a second device early.
:::

## Check who you are talking to

The conversation has a code of 30 digits. Compare it with the other person's, best in person or in a video call. If the codes match, nobody has put their own keys between you.

If Slyng says that somebody's security code changed, ask them whether they started over or changed devices before you press **Accept the new code**.

## What the host can still see

- who writes to whom, and when
- roughly how long a message is, and how big a file is
- reactions

The host can't read messages or files. A dishonest host could still hold messages back, change their order or show you an older version of an edited message.

## Limits you should know

- **The web app comes from the host.** In a browser, the site sends you the program that does the encrypting. A dishonest host could send a changed one. The installed apps don't have this problem, because the program is on your device.
- **Old messages aren't protected from a stolen key.** Somebody who gets hold of a device's keys can read the messages those keys open, not only new ones.
- **Removing a device doesn't erase it.** It gets no new messages, but keeps what it had. Signing out also leaves the keys on the device.
- **Private windows** often can't keep keys, so encryption may not work there.
- **Some features are missing.** There are no link previews, GIF search or files from your library, and files can be up to 100 MB.
- **Notifications** never include the text.

Search works, with **Search this conversation**. It runs on your device.

## After the update to 1.4

Encrypted messages have new keys, made to hold up against quantum computers as well. The first of your devices that opens the new version switches by itself, and your older messages stay readable there. Approve your other devices once more, as described above. The 30 digits of your conversations become different ones, the same for both of you, but nobody sees a warning.

You and the other person both need the new version to write to each other. Until they have it, Slyng says so in the conversation. In a browser, reloading the page is enough.

If your ID changes, your conversations go on in the same way.

If you want to know how it works inside, read the [specification](/specs/encrypted-messages).
