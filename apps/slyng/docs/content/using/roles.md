---
title: Roles and permissions
description: Every permission in a Slyng server, who has it at the start, and how roles, channels and personal settings add up.
status: available
since: '1.0'
order: 2
---

A role is a named set of permissions. You make roles in **Server Settings**, under **Roles**, and give them to people from their **Moderation View**. Everybody in the server has the role `everyone`.

For each permission, a role says **Allow**, **Deny** or **Inherit**. Inherit means the role has no opinion and the roles below it decide.

## All permissions

The last column says whether `everyone` has the permission in a new server.

| Permission            | What it allows                                                        | At the start |
| --------------------- | --------------------------------------------------------------------- | ------------ |
| Administrator         | Everything, except acting on people and roles at or above their own   | No           |
| Manage Server         | Change the server's settings                                          | No           |
| Manage Roles          | Make, change and give out roles below their own                       | No           |
| Manage Channels       | Make, change and delete channels, categories and webhooks             | No           |
| Manage Emoji          | Add and remove server emoji, stickers and GIFs                        | No           |
| Kick Members          | Remove people, who can come back with an invite                       | No           |
| Ban Members           | Remove people and keep them out                                       | No           |
| Time Out Members      | Stop people from posting, reacting and joining calls for a while      | No           |
| Review Applications   | Let people in who [applied](/using/find-servers), or decline them     | No           |
| Create Invites        | Make invites                                                          | Yes          |
| Manage Invites        | See and revoke everybody's invites                                    | No           |
| View Audit Log        | Read the record of changes                                            | No           |
| View Removed Messages | Show deleted messages in a channel                                    | No           |
| View Trash            | See and restore deleted things                                        | No           |
| Hard Delete           | Delete things in the trash forever                                    | No           |
| Read Messages         | See a channel and its messages                                        | Yes          |
| Send Messages         | Write in text channels and threads                                    | Yes          |
| Manage Messages       | Delete and pin others' messages, and handle reports                   | No           |
| Embed Links           | Links get a preview, and bots can send embeds                         | Yes          |
| Attach Files          | Send files, pictures and GIFs                                         | Yes          |
| Add Reactions         | React to messages and vote in polls                                   | Yes          |
| Create Polls          | Post polls                                                            | Yes          |
| Mention @everyone     | Notify everybody at once                                              | No           |
| Connect to Voice      | Join calls in voice channels                                          | Yes          |
| Speak                 | Use microphone and camera, share a screen. Others can join and listen | Yes          |
| Mute Members          | Take away someone's sound in every call of the server                 | No           |
| Deafen Members        | Take away what someone hears and sees in every call                   | No           |

::: warning
Before Slyng 1.4, Embed Links, Attach Files, Speak, Mute Members and Deafen Members had no effect. If you denied one of them back then, it counts now. Look through your roles after the update. They are only about servers, not about direct messages and groups.
:::

## Who can change what

The owner can do everything. Everybody else is limited by their highest role in the list.

- You can only manage roles below your highest one, and people whose highest role is below yours.
- You can only allow or deny permissions you have yourself.

## Permissions for one channel or person

The shield next to a channel or category sets permissions there for a role or for one person. **User permissions** in a member's Moderation View does the same for one person in the whole server.

Slyng works through these settings in order, and a later one overrules an earlier one.

1. Server roles, from the lowest to the highest.
2. What is set for the person in the whole server.
3. What is set for their roles on the category.
4. What is set for their roles on the channel.
5. What is set for the person on the category.
6. What is set for the person on the channel.

Administrators and the owner skip all of this. Nobody can do anything in a channel they can't read, even if another permission is allowed there.

## Examples

**An announcement channel.** On the channel, deny Send Messages for `everyone` and allow it for the role of the people who announce.

**A private channel.** On the channel, deny Read Messages for `everyone` and allow it for one role.

To check your work, open somebody's Moderation View and choose **View server as user**. It lists the server's categories and channels with the permissions that person has in each. It works for people whose highest role is below yours.
