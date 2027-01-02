---
title: Servers and channels
description: Create a server, add channels and categories, invite people, moderate members, handle reports, and restore or delete things.
status: available
since: '1.0'
order: 1
---

## Create a server

Press the plus button in the column of servers, give the server a name and press **Create**. A description, icon, banner and invite page background are optional, and you can change them later.

You become the owner. The server starts with one text channel, `general`, and one role that everybody has.

## Add channels

Open the menu on the server's name, choose **Server Settings** and then **Channels**. There are three kinds of channel.

- **Text** channels are for messages, files, polls and threads.
- **Voice** channels are for calls with sound, cameras and shared screens.
- **Dashboard** channels show the [website of a bot](/bots/dashboards) in this server. The app opens it only when someone asks.

Categories group channels under a heading. Drag channels and categories to put them in order.

When you edit a text channel you can give it a **Topic**, which shows at the top, and turn on **Slow mode**. Slow mode makes people wait between messages, from 5 seconds up to 6 hours. It doesn't slow down webhooks or people who have Manage Messages or Manage Channels.

The shield next to a channel or category opens its permissions. Use it for a channel that only some people may read, or where only some may write. [Roles and permissions](/using/roles) explains how these add up.

## Add a bot

A bot doesn't use an invite. Its maker gives you an install link, and you pick the server and its permissions there. This works for [public bots](/bots/sharing) and for your own.

## Let a bot act for you

A bot can ask to do things in your name, such as posting your scores. It sends you a link or a button, which opens a page of your site. There you see who made the bot, what it learns about you, and a switch for each thing it wants to do. You also pick the servers and how long it lasts. If you refuse, it can't ask again for an hour.

- What it sends for you says so next to your name, such as "Ines, through Scorekeeper".
- It can never do more than you could yourself, and it never gets your password, your keys or your encrypted conversations.
- If you let it read your direct messages, the people you write with see that before they write.
- Under **Settings → Connections** you see what each bot may do and when it last did something, and you can end it there.

The switch **Bots may act for members** in the server settings decides whether that works in your server. It is on at first, and then only works for bots that were added to the server.

## Invite people

If your server should be found without an invite, [put it on the public list](/using/find-servers). If people have to apply, that counts for invites too.

For a quick link, choose **Invite People** in the server menu and send the link.

For more control, open **Server Settings**, then **Invites**. There you can set a label, how often the invite can be used and when it expires. You can also limit who may use it: anyone, people from one site, or one person by handle or DID. People with Manage Invites can see all invites and revoke them.

## Moderate

Press a member's name and open **Moderation View**. What you see there depends on your permissions.

| Action   | What it does                                                                                                             |
| -------- | ------------------------------------------------------------------------------------------------------------------------ |
| Time out | For 1 minute up to 4 weeks, the person can read but can't post, react or join calls. It has no effect on administrators. |
| Kick     | Removes the person. They can come back with an invite.                                                                   |
| Ban      | Removes the person and keeps them out until you unban them. You can also delete their recent messages.                   |
| Purge    | Deletes messages this person wrote.                                                                                      |

You can only act on people whose highest role is below yours. Reasons you write down are kept in the **Audit Log**, which is in the server menu and records changes to channels, roles, members and more. **Who signed this** on an entry shows whose key it was.

## Reports

Anyone can choose **Report to moderators** on a message or on a member's card. People with Manage Messages find these under **Reports** in the server menu, see who sent them, and mark them resolved or dismissed. The person who was reported isn't told.

Reports go to the moderators of the server. They don't go to the host of the site, and direct messages have no moderators. In a direct message, [block the person](/using/privacy) instead.

## Trash

Deleted channels, roles and messages go to **Trash** in the server settings, where people with View Trash can restore them. They stay there until somebody with Hard Delete chooses **Delete forever**. Nothing empties the trash by itself, so deleting a message doesn't erase it right away.

## Emoji and GIFs

Under **Emoji** in the server settings you can add up to 250 emoji and stickers and 250 GIFs for members. A GIF can be up to 8 MB.

## Webhooks

**Webhooks** in the server settings gives you an address that posts messages in a channel, for example when a build finishes. See [Webhooks](/bots/webhooks).

## Hand over or delete a server

The owner finds both under **Danger zone**. After a transfer, the old owner gets an administrator role called Former Owner, which the new owner can remove. Deleting a server is permanent, and it doesn't go to the trash.

An owner can't leave their server. Transfer it first, or delete it.
