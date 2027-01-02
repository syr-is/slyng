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

## Friends and followers

Being friends and following are separate. You can do either without the other.

|                  | Do they have to agree? | What it is for                                                                          |
| ---------------- | ---------------------- | --------------------------------------------------------------------------------------- |
| **Follow**       | No                     | Their public posts and their stories for followers show up in [your feed](/using/feed)  |
| **Friend**       | Yes                    | You can write to each other without a request, and see each other's stories for friends |
| **Close friend** | No                     | They see your stories for close friends. They aren't told that they are on your list    |

To mark a friend as a close friend, press the star on their card or in **Friends**. Only you see your list.

## Who can reach you

**Settings**, then **Privacy**, has these choices.

| Setting                      | Choices                                      |
| ---------------------------- | -------------------------------------------- |
| Who can DM me                | Anyone, friends only, or no one              |
| Who can send friend requests | Anyone, people who share a server, or no one |

## Block or ignore

**Block** cuts you off from each other, in both directions.

- Neither of you can write to, befriend, follow, mention or answer the other.
- Neither sees the other's posts and stories while signed in here.
- You stop being friends, and neither follows the other any more.
- In servers you share, both of you see "Blocked message" in place of what the other writes.

The other person finds you under **Blocked by**, in **Blocked**. Only you can end it. A block counts on this site. Your public posts can still be read by anyone who isn't signed in, and on other sites.

**Ignore** is quieter. Their direct messages still arrive, without a notification, under **Ignored**.

Both lists are under **Home**.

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

## Who signed a message

Your device signs what you write, and so does a moderator's device when it deletes a message or bans someone. Point at a message, or tap it, and press **Who signed this**. One sentence tells you who it was, and a table below shows the keys.

| It says                             | What that means                                                                                |
| ----------------------------------- | ---------------------------------------------------------------------------------------------- |
| Signed by Ines, on their own device | A key that only that device has signed it                                                      |
| Signed by chat.example for Ines     | The site signed, because the device had no key. That is the word of the site and proves less   |
| Signed by Scorekeeper for Ines      | A bot did it, with permission from Ines                                                        |
| Not signed                          | Normal for messages from before 1.4, and for some that bots and accounts from other sites send |

Under **Details**, **Copy proof** gives you something that others can check without Slyng. It doesn't contain the text. Direct messages and groups don't have it, so nobody can use it to prove to others what you wrote there.

The result is worked out by your site. To check it without trusting the host, use the proof. The [specification](/specs/signed-actions) says how.

**Settings**, then **Security**, lists the devices that sign for you. **End** signs a device out, and what it signed before stays valid.

If you let a [bot act for you](/using/servers#let-a-bot-act-for-you), what it does is shown as done through that bot, next to your name. If someone you write with lets a bot read their direct messages, a line above the text field says so. Bots can't read encrypted conversations.

## What other websites can see

Pictures and link previews from other websites come through your site, so those websites don't see your address. There are three exceptions. Video players, such as YouTube's, connect to their own website directly, and so does the GIF search. A file that is too big for your site to pass on loads directly only if you agree.

Bots can have a [dashboard](/bots/dashboards), which is a website of whoever made the bot. Nothing loads from it until you press **Open**. Then it sees your address, as any website does, and gets an ID for you that no other bot gets. In the desktop and phone apps it opens in a window or sheet of its own, which can't reach the app or your account. It only learns who you are if you agree. **Settings**, then **Bots**, lists those you told, and there you can stop.

A dashboard in a server can also ask who your friends are. If you agree, it learns who you are too, and gets those of your friends who are in that server and told the same bot who they are. You can stop sharing your friends and go on sharing who you are. So if you tell a bot who you are, a friend can let it know that you are friends. Someone you blocked can't.

When you [sign in to another website with Slyng](/bots/sign-in), your site shows you which website it is and what it learns. That can be nothing except that you are the same person each time. Your password never goes there. **Settings**, then **Connections**, lists these websites. If you remove one, it has to ask you again. Websites can have the site tell them, so that they sign you out. They may keep what they already know.

When you follow a link to another website, Slyng asks first. You can add websites you trust under **Trusted domains** in Settings.

## Keep your account safe

**Settings**, then **Security**, has a second step for signing in, your devices with a button to sign each one out, a new recovery code, and **Change password**, which signs you out everywhere else.

## Delete your account

You can delete a local account in **Settings**, under **Security**, with **Delete account…**. You are asked for your password, and you can [export a copy](/using/exports) first.

- If you own servers, hand them over or delete them first.
- Your messages stay under the name "Deleted account", unless you choose **Also erase all my messages**. Files you sent are removed in both cases.
- The signatures on your messages and your devices' keys are deleted. Messages that stay show "Not signed".
- Your bots are deleted with your account.
- Other sites aren't told. What they already copied, such as your public profile, may stay there.

If your account is from another site, delete it there.
