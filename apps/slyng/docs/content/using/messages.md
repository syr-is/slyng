---
title: Messages
description: Use bot commands, reply, react, pin, start threads and polls, search a server, message people directly, and choose which messages notify you.
status: available
since: '1.0'
order: 3
---

## Write a message

Type and press Enter. To send files, drop them on the window, paste them, or use **Attach file**. **From my syr uploads** picks a file you already have in your library. If your site has a GIF service set up, you can search it next to the emoji button.

Pictures and videos of a message form one album. Sounds play right there, and other files are listed below with a button to download them all.

Links get a preview by themselves. Your site fetches it, so the other website doesn't see your address.

A link to another website shows you the address and asks before it opens. Links to your own site, such as invites, open in the app.

## Use a command

Type `/` to see the commands of the bots in a channel, and keep typing to narrow them down. The up and down arrows move through the list, Enter or Tab picks one, and Escape closes it.

When several bots have commands there, their pictures are beside the list, or above it where there's little room. Choose one to see only its commands, or **All** for everyone's. On a keyboard, hold Alt (Option on a Mac) and press up or down to switch between bots. If the bot you chose has no such command but another one does, the list offers to switch.

Under **All**, the commands you use most come first. They are counted on this device only, so another browser has its own order, and nothing about it is sent to the site.

If no bot has commands for you in the channel, the list says so. A message that starts with a slash but isn't a command is sent like any other. There are no commands in encrypted conversations.

## Do something with a message

Move the pointer over a message, or tap it on a phone.

- **React** adds an emoji.
- **Reply** answers it. One message can answer up to five others.
- **Start a thread** opens a side conversation about it.
- **Edit** changes a message of your own. Polls can't be edited.
- **Pin** keeps it in the channel's pinned messages. This needs Manage Messages.
- **Who signed this** shows [which key signed it](/using/privacy#who-signed-a-message).
- **Report to moderators** sends it to the people who moderate the server.
- **Delete** removes your own message, or somebody else's if you have Manage Messages.

::: note
A deleted message disappears for others, but it stays in the database, and in a server it goes to the trash. Members with View Removed Messages can still show it. See [Trash](/using/servers).
:::

## Threads

A thread keeps a longer discussion out of the way of the channel. You can start one from any message in a text channel, and each message can have one.

You follow a thread by yourself once you write in it or are mentioned in it, and you can **Unfollow** it. After 7 days without messages a thread is archived. Anyone who can write in the channel can reopen it. The person who started it, and people with Manage Channels, can rename or archive it.

**Threads** at the top of the channel lists them all.

## Polls

Choose **Create a poll** next to the message box in a server channel. A poll has a question and 2 to 10 options, and stays open from 1 hour to 4 weeks. You can let people pick more than one option.

Everybody can see who voted for what, unless you choose **Anonymous**. An anonymous poll hides the names from members. The host could still look them up in the database.

You can end your own poll early with **End now**, and so can people with Manage Messages.

## Search a server

**Search messages** at the top of a channel looks through every channel and thread of the server that you can read. Deleted messages don't show up.

- **Beside the chat.** On a wide screen the results stay next to the chat while you open them and move between the server's channels. On a phone they take the whole page, and are there again when you come back. They follow what happens: new messages appear, and edited or deleted ones change or go.
- **Filters.** The **Filters** button opens a window for them: several people, several channels, messages that mention somebody, messages by people or by bots, pinned messages and dates. You can also type them, such as `from:`, `in:` or `has:`. With several kinds of content chosen, a message needs any one of them. Links, pictures, videos, sound, files, embeds and polls count.
- **Order.** Newest or oldest first, with **Load more** at the end.
- **Old messages.** A result opens in its place, however old it is. **Go to newest** brings you back.
- **Direct messages and groups** have a search too. Messages that aren't encrypted are searched by the site, encrypted conversations by your own device, which doesn't tell the site what you look for. Messages from before encryption was turned on are found too, and say that they aren't encrypted.

Search finds any part of a word, in any case, but accents have to match. A search that finds little in a very large server can take a few seconds, and shows how far back it has got.

## Direct messages and groups

You can write to anybody who has used this site at least once. If you aren't friends, your first message is a [request](/using/privacy) that they accept or decline.

**New group** starts a conversation with up to 50 people, chosen from your friends. Everybody in the group can add their own friends and change the group's name and picture. Only the owner can remove people. When the owner leaves, the group passes to whoever has been in it the longest.

## Notifications

In a new server you are notified when somebody mentions you. Direct messages and threads you follow always notify you. To change this, open **Notifications** in the menu of a server, channel or thread and choose **Every message**, **Only mentions** or **Nothing**. A channel can also use the **Same as server** setting.

To get notifications while Slyng is closed, open **Settings**, then **Notifications**, and turn on **Notify me on this device**. You do this in each browser you use. On an iPhone or iPad, add Slyng to the Home Screen first.

Notifications don't show what was written unless you turn on **Show message text**. They pass through the servers of your browser's maker, encrypted for your browser.

### In the Android app

Android apps can't wait for messages themselves without using up the battery. One app on the phone does it for all the others, and you choose which. Slyng uses an open standard for this, [UnifiedPush](https://unifiedpush.org/users/distributors/).

- **With Google's services**, turn on **Notify me on this device** and you're done. Google delivers the notifications.
- **Without Google**, install an app such as Sunup or ntfy first and open it once. If you have one, Slyng prefers it over Google.
- **With more than one**, choose under **Delivered by** which one to use.

Whoever delivers can see that something arrived and when, but not what it says. It's encrypted for the app on your phone.

If you remove the app that delivers, open Slyng once so that it can sign up with another one.

### When you get none

You get no notifications while your status is **Do Not Disturb**, and none from people you blocked or ignored.
