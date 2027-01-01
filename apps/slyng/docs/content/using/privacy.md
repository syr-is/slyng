---
title: Privacy
description: Decide who can write to you, block or ignore people, delete your account, and see exactly what the host of your site can read.
status: available
since: '1.0'
order: 6
---

## Message requests

When somebody who isn't your friend writes to you for the first time, the message waits under **Message requests**. You get no notification. You can read the text, but pictures, files and link previews stay hidden. Slyng also shows which servers and friends you have in common.

- **Accept**, or a reply, turns it into a normal conversation.
- **Decline** removes it. The sender isn't told.
- **Block** also keeps them from writing again.

A person can send 20 requests an hour. Bots can only write first to people who share a server with them.

## Who can reach you

**Settings**, then **Relations**, has two choices.

| Setting                      | Choices                                      |
| ---------------------------- | -------------------------------------------- |
| Who can DM me                | Anyone, friends only, or no one              |
| Who can send friend requests | Anyone, people who share a server, or no one |

## Block or ignore

**Block** stops direct messages and friend requests from a person. In servers you share, their messages show as "Blocked message".

**Ignore** is quieter. Their direct messages still arrive, without a notification, under **Ignored**.

Both lists are in **Settings**, under **Relations**.

## What the host can see

The person who runs your site has access to its database and files. Encryption changes what they can read there.

| What                                           | Can the host read it?               |
| ---------------------------------------------- | ----------------------------------- |
| Messages in server channels and threads        | Yes                                 |
| Groups, and direct messages without encryption | Yes                                 |
| Deleted messages, until they are erased        | Yes, unless they were encrypted     |
| Encrypted direct messages and their files      | No                                  |
| Sound, video and screens in calls              | No                                  |
| Who you write to or call, and when             | Yes                                 |
| Files in your library, private ones too        | Yes                                 |
| Votes in anonymous polls                       | Yes                                 |
| The address your device connects from          | Yes                                 |
| Your password and recovery code                | They aren't stored in readable form |

Files and pictures in chats without encryption have a web address of their own. Anyone who has that address can open them, also without an account.

Moderators of a server have nothing to do with this list. They see what their [role](/using/roles) lets them see in their own server.

Messages in servers, groups and ordinary direct messages aren't signed. That someone wrote something is the word of the site. Encrypted direct messages are signed by the device that sent them, and the other person's app checks that.

If you let a [bot act for you](/using/servers#let-a-bot-act-for-you), what it does is signed with its own key and shown as done through that bot. If someone you write with lets a bot read their direct messages, a line above the text field says so. Bots can't read encrypted conversations.

::: draft
[Signed actions](/specs/signed-actions) would let anyone check who wrote a message.
:::

## What other websites can see

Pictures and link previews from other websites come through your site, so those websites don't see your address. There are three exceptions. Video players, such as YouTube's, connect to their own website directly, and so does the GIF search. A file that is too big for your site to pass on loads directly only if you agree.

Bots can have a [dashboard](/bots/dashboards), which is a website of whoever made the bot. Nothing loads from it until you press **Open**. Then it sees your address, as any website does, and gets an ID for you that no other bot gets. In the desktop and phone apps it opens in a window or sheet of its own, which can't reach the app or your account. It only learns who you are if you agree. **Settings**, then **Bots**, lists those you told, and there you can stop.

When you [sign in to another website with Slyng](/bots/sign-in), your site shows you which website it is and what it learns. That can be nothing except that you are the same person each time. Your password never goes there. **Settings**, then **Connections**, lists these websites. If you remove one, it has to ask you again. Websites can have the site tell them, so that they sign you out. They may keep what they already know.

When you follow a link to another website, Slyng asks first. You can add websites you trust under **Trusted domains** in Settings.

## Keep your account safe

**Settings**, then **Security**, has a second step for signing in, your devices, a new recovery code, and **Change password**, which signs you out everywhere else.

## Delete your account

You can delete a local account in **Settings**, under **Security**, with **Delete account…**. You are asked for your password, and you can [export a copy](/using/exports) first.

- If you own servers, hand them over or delete them first.
- Your messages stay under the name "Deleted account", unless you choose **Also erase all my messages**. Files you sent are removed in both cases.
- Your bots are deleted with your account.
- Other sites aren't told. What they already copied, such as your public profile, may stay there.

If your account is from another site, delete it there.
