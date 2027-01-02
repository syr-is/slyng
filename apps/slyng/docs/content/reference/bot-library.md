---
title: Bot library
description: The classes, methods and events of @slyng/bot, the library for writing bots in TypeScript and JavaScript.
status: available
since: '1.3'
order: 2
---

`@slyng/bot` 1.3 works with Node.js 20 and newer, and with 22 and newer if the bot joins calls. It has types for TypeScript, and it can be loaded with `import` or `require`. It is under the MIT licence. [Your first bot](/bots/quick-start) shows how to install it. For Python there is [another library](/bots/python) with the same features.

Methods that ask the server give a promise. They fail with a [`SlyngError`](#slyngerror).

## Client

```typescript
import { Client } from '@slyng/bot';

const client = new Client({
	url: 'https://chat.example.com',
	presence: { status: 'online', customStatus: 'Type /help' }
});
client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

| Option          | What it is                                                                                                  |
| --------------- | ----------------------------------------------------------------------------------------------------------- |
| `url`           | The address of the Slyng site                                                                               |
| `presence`      | `status` (`online`, `idle`, `dnd` or `invisible`), `customStatus` and `customEmoji`                         |
| `key`           | The bot's own key, from `newBotKey()` or `/developers`. Needed to [act for people](/bots/acting-for-people) |
| `expect`        | `'production'` or `'sandbox'`. With a token of the other kind, `login()` fails with `wrong_environment`     |
| `allowInsecure` | Allows `http://` to another computer. Anyone on the way can then read the token                             |

| Method or property                            | What it does                                                                                              |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `login(token)`                                | Connects, and stays connected                                                                             |
| `destroy()`                                   | Disconnects and leaves all calls                                                                          |
| `isReady()`                                   | Whether it is connected                                                                                   |
| `user`                                        | The bot itself, or `null` until it is ready                                                               |
| `environment`                                 | `{ kind, name }`: whether it is the live bot or a [sandbox](/bots/sandboxes), or `null` until it is ready |
| `servers.cache`                               | The servers the bot is in                                                                                 |
| `channels.cache`, `channels.fetchDirect()`    | Channels it can read, and its direct messages                                                             |
| `users.cache`, `users.fetch(user, { force })` | People it has seen, or anyone by DID                                                                      |
| `users.send(user, message)`                   | Writes a direct message                                                                                   |
| `commands.set(list)`, `commands.fetch()`      | Commands that work everywhere                                                                             |
| `presences`, `voiceStates`                    | Who is online, and who is in a call, by DID                                                               |
| `voiceStatesOf(user)`                         | Every call someone is in. Only bots have several                                                          |
| `calls`                                       | The calls the bot is in, by the ID of the channel                                                         |
| `setPresence(presence)`                       | Changes the bot's status                                                                                  |
| `requestGrant(options)`                       | Asks someone to let the bot know them or act for them                                                     |
| `as(grant)`                                   | Does things for someone who allowed it                                                                    |
| `voiceState`, `setVoiceState(state)`          | What others see of the bot in the call it joined last, and of any call. `join()` sets it by itself        |

## Events

Listen with `client.on(name, listener)`. An update gives the object before and after the change. The one before is `null` if the bot didn't know it.

| Event                                                | Gives                                                                           |
| ---------------------------------------------------- | ------------------------------------------------------------------------------- |
| `ready`                                              | The client. Once, when it is connected for the first time                       |
| `reconnecting`                                       | `{ attempt, delayMs }`                                                          |
| `resumed`                                            | `{ missed }`, which is true if events were lost                                 |
| `error`                                              | An error. A program without a listener for it ends                              |
| `messageCreate`                                      | A message, also the bot's own                                                   |
| `messageUpdate`                                      | The message before and after                                                    |
| `messageDelete`                                      | `{ id, channel, message }`. `message` is `null` if the bot didn't know it       |
| `messageReactionAdd`, `messageReactionRemove`        | `{ messageId, channel, message, value, kind, imageUrl, viaBot }`, and the user  |
| `messagePin`, `messageUnpin`                         | `{ messageId, channel, message, pinnedBy, viaBot }`                             |
| `pollUpdate`                                         | `{ messageId, channel, message, results, endsAt }`                              |
| `typingStart`                                        | `{ channel, user }`                                                             |
| `threadUpdate`                                       | The thread before and after. Also when it starts or gets a message              |
| `interactionCreate`                                  | An [interaction](#interactions)                                                 |
| `grantEnding`, `grantEnded`                          | `{ grantId, expiresAt }` 3 days before, and `{ grantId, code }` when it is over |
| `channelCreate`, `channelUpdate`, `channelDelete`    | The channel                                                                     |
| `categoryCreate`, `categoryUpdate`, `categoryDelete` | The category. For the last one `{ id, server }`                                 |
| `roleCreate`, `roleUpdate`, `roleDelete`             | The role                                                                        |
| `memberJoin`, `memberUpdate`, `memberLeave`          | The member                                                                      |
| `presenceUpdate`, `userUpdate`, `voiceStateUpdate`   | The status, person or place in a call, before and after                         |
| `serverCreate`, `serverUpdate`, `serverDelete`       | The server. The first and last also when the bot was added or removed           |
| `invitesUpdate`, `emojisUpdate`, `overridesUpdate`   | The server. Fetch them again if you need them                                   |

`userIdChange` tells you that someone's account has a [new ID](/roadmap/post-quantum-migration), with `from` and their `user`. Rename whatever you keep about them.

## Message

| Properties                                                    | What they are                                                        |
| ------------------------------------------------------------- | -------------------------------------------------------------------- |
| `id`, `channelId`, `authorId`                                 | IDs                                                                  |
| `author`, `member`, `channel`, `server`, `thread`             | The objects they belong to. Some can be `null`                       |
| `content`, `embeds`, `components`, `attachments`, `reactions` | What is in it                                                        |
| `poll`, `pollResults`                                         | The poll in it, or `null`                                            |
| `replyTo`, `mentions`                                         | IDs of messages it answers, and DIDs it mentions                     |
| `interaction`, `threadId`, `type`                             | Where it came from, and what started from it                         |
| `viaBot`, `actionId`                                          | The bot that sent it for its author, and the signed action behind it |
| `createdAt`, `editedAt`, `pinned`, `deleted`, `ephemeral`     | Its state                                                            |

| Methods                                                        | What they do                              |
| -------------------------------------------------------------- | ----------------------------------------- |
| `reply(message)`, `edit(changes)`, `delete()`, `fetch()`       | Answer, change, delete, or get it anew    |
| `react(emoji)`, `removeReaction(emoji)`                        | The bot's own reactions                   |
| `pin()`, `unpin()`, `startThread(name)`                        | Pins and threads                          |
| `endPoll()`, `fetchVoters(option, { limit, offset })`          | Polls                                     |
| `isMentioned(user)`                                            | Whether it mentions someone, or everyone  |
| `awaitComponent(options)`, `createComponentCollector(options)` | Wait for presses on its buttons and menus |

Wherever you send a message, you can give a text or an object with `content`, `embeds`, `components`, `replyTo`, `files` and `attachments`. `edit()` takes the first three.

## Channels

`TextChannel` is anything people write in, also a direct message. `ThreadChannel` and `VoiceChannel` can do the same and more. Tell them apart with `isThread()`, `isVoice()` and `isDirect()`.

| Method or property                                                                                                   | What it does                                            |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `id`, `name`, `topic`, `type`, `position`, `slowModeSeconds`, `categoryId`, `serverId`, `createdAt`, `lastMessageAt` | What it is                                              |
| `server`, `recipient`                                                                                                | Its server, or the other person in a direct message     |
| `send(message)`, `setTyping()`                                                                                       | Write, or show that the bot is writing                  |
| `createPoll({ question, options, hours, multiple, anonymous })`                                                      | Posts a poll                                            |
| `messages.fetch(id)`, `messages.fetch({ limit, before, after })`                                                     | Older messages                                          |
| `messages.cache`, `messages.fetchPins()`, `messages.delete(message)`                                                 | Known and pinned messages                               |
| `purge(count, filter)`                                                                                               | Looks at the latest messages and deletes those that fit |
| `awaitMessage(options)`, `createMessageCollector(options)`                                                           | Wait for messages                                       |
| `createComponentCollector(options)`                                                                                  | Wait for presses in the whole channel                   |
| `edit({ name, topic, category, slowModeSeconds })`, `setName()`, `setTopic()`, `delete()`                            | Change it                                               |
| `fetchThreads()`, `fetchMyPermissions()`                                                                             | Its threads, and what the bot may do                    |

A thread also has `parent`, `parentId`, `rootMessageId`, `createdBy`, `messageCount`, `activeUntil`, `archived` and `setArchived(archived)`. A voice channel has `voiceStates`, `join()` and `call`, which is the bot's call there or `null`.

## Server

| Property or method                                                                         | What it does                                                                                               |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `id`, `name`, `description`, `iconUrl`, `bannerUrl`, `ownerId`, `memberCount`, `createdAt` | What it is                                                                                                 |
| `channels`                                                                                 | `cache`, `fetch()`, `create({ name, type, category })`, `setOrder(channels, category)`                     |
| `categories`                                                                               | `cache`, `fetch()`, `create(name)`. A category has `setName()` and `delete()`                              |
| `members`                                                                                  | `cache`, `me`, `fetch(id)`, `fetch({ limit, offset, query })`, `kick()`, `ban()`, `unban()`, `fetchBans()` |
| `roles`                                                                                    | `cache`, `fetch()`, `create({ name, color, allow, deny })`. A role has `edit()` and `delete()`             |
| `invites`                                                                                  | `fetch()`, `create({ maxUses, expiresInSeconds, label })`, `delete(code)`                                  |
| `emojis`                                                                                   | `fetch()`, by the name of the emoji                                                                        |
| `overrides`                                                                                | `fetch()`, `set({ scope, target, allow, deny })`, `delete(override)`                                       |
| `commands`                                                                                 | `set(list)`, `fetch()`, for this server only                                                               |
| `voiceStates`                                                                              | Who is in a call here                                                                                      |
| `edit({ name, description, iconUrl, bannerUrl })`, `leave()`                               | Change it, or leave it                                                                                     |
| `searchMessages(query, options)`                                                           | Searches its messages. [All the options](#searching-messages)                                              |
| `fetchMyPermissions()`                                                                     | What the bot may do                                                                                        |

`roles.cache` is filled once you call `roles.fetch()`. `members.cache` has the members the bot has come across.

### Searching messages

`searchMessages()` takes the same filters as the app: `from`, `in` and `mentions`, each with a list, `has` with any of `link`, `image`, `video`, `audio`, `file`, `embed` and `poll`, `author` (`people` or `bots`), `pinned`, `since`, `until` and `order` (`newest` or `oldest`). The result is a list with a `next`. Pass it as `cursor` to get the next page:

```typescript
let page = await server.searchMessages('invoice', { has: ['file'] });
while (page.next)
	page = await server.searchMessages('invoice', { has: ['file'], cursor: page.next });
```

`has` finds messages with any of the kinds. A page has 50 messages at most.

## Member, User and VoiceState

A `Member` is someone in one server, and a `User` is the person.

| `Member`                                                                                             | What it does                                |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `id`, `serverId`, `nickname`, `displayName`, `joinedAt`, `timeoutUntil`, `roleIds`, `user`, `server` | What it is                                  |
| `roles.add(...roles)`, `roles.remove(...roles)`, `roles.has(role)`, `roles.ids`, `roles.cache`       | Their roles                                 |
| `timeout(ms, reason)`                                                                                | Stops them from writing. `null` ends it     |
| `kick(reason)`, `ban({ reason, deleteMessageSeconds })`                                              | Takes them out                              |
| `purge(seconds)`                                                                                     | Deletes what they wrote in the last seconds |

| `User`                                                                         | What it does                                                      |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `id`, `username`, `displayName`, `name`, `avatarUrl`, `bio`, `bot`, `presence` | What it is. `id` is the DID, and `name` is the best name there is |
| `partial`, `fetch()`                                                           | Whether the profile is still missing, and getting it              |
| `send(message)`, `createDM()`                                                  | Direct messages                                                   |

A user in a text becomes a mention: `` `Hello ${user}` ``.

A member has `voiceMuted` and `voiceDeafened`, and the methods `setMute(on)` and `setDeaf(on)` for the calls of the server. A `VoiceState` has `serverMute` and `serverDeaf`, which say the same for someone in a call. `CommandBuilder` has `setBotPermissions()`, and a message you sent has [`missing`](/bots/limits#errors).

A `VoiceState` has `userId`, `channelId`, `serverId`, `selfMute`, `selfDeaf`, `hasCamera`, `hasScreen`, `user`, `channel` and `server`.

## Interactions

Find out what you have with `isCommand()`, `isAutocomplete()`, `isButton()`, `isSelect()`, `isComponent()` (a button or a menu), `isForm()` and `isRepliable()` (anything but autocomplete). All of them have `id`, `type`, `user`, `userId`, `member`, `channel`, `channelId`, `server`, `serverId`, `createdAt` and `permissions`, which is what the person may do in the channel.

| Class                     | Has                                                                                            |
| ------------------------- | ---------------------------------------------------------------------------------------------- |
| `CommandInteraction`      | `commandName`, `commandId`, `options`, `showForm()`                                            |
| `ComponentInteraction`    | `customId`, `componentType`, `values`, `message`, `update()`, `deferUpdate()`, `showForm()`    |
| `FormInteraction`         | `customId`, `fields`, `message`, `update()`                                                    |
| `AutocompleteInteraction` | `commandName`, `commandId`, `options`, `focused`, `respond(choices)`                           |
| The first three           | `reply()`, `deferReply()`, `editReply()`, `followUp()`, `deleteReply()`, `replied`, `deferred` |

`options` has `get()`, `has()`, `getString()`, `getInteger()`, `getNumber()`, `getBoolean()`, `getUser()`, `getChannel()`, `getRole()` and `getSubcommand()`. How to answer is explained under [buttons, menus and forms](/bots/interactions).

## Builders

Builders check your values and make the objects that Slyng expects. Plain objects work too.

| Builder             | Methods                                                                                                                                                                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `CommandBuilder`    | `setName`, `setDescription`, `addSubcommand`, `setRequiredPermissions`, `setDirectMessages`, `addOption`, and `addStringOption`, `addIntegerOption`, `addNumberOption`, `addBooleanOption`, `addUserOption`, `addChannelOption`, `addRoleOption` |
| `SubcommandBuilder` | `setName`, `setDescription` and the same methods for options                                                                                                                                                                                     |
| `OptionBuilder`     | `setName`, `setDescription`, `setRequired`, `addChoices`, `setAutocomplete`, `setMinValue`, `setMaxValue`, `setMinLength`, `setMaxLength`                                                                                                        |
| `EmbedBuilder`      | `setTitle`, `setDescription`, `setUrl`, `setColor`, `setThumbnail`, `setImage`, `setAuthor`, `setFooter`, `setTimestamp`, `addFields`                                                                                                            |
| `RowBuilder`        | `new RowBuilder(...components)`, `addComponents`                                                                                                                                                                                                 |
| `ButtonBuilder`     | `setCustomId`, `setLabel`, `setStyle`, `setUrl`, `setEmoji`, `setDisabled`                                                                                                                                                                       |
| `SelectBuilder`     | `setCustomId`, `setPlaceholder`, `addOptions`, `setMinValues`, `setMaxValues`, `setDisabled`                                                                                                                                                     |
| `FormBuilder`       | `setCustomId`, `setTitle`, `addFields`                                                                                                                                                                                                           |

## Collector and Collection

A `Collector` gathers messages or presses until it ends. Its options are `filter`, `time` and `idle` in milliseconds, and `max`. It emits `collect` with each one, and `end` with all of them and a reason: `time`, `idle`, `max`, `stopped`, `deleted`, `destroyed`, or the text you gave to `stop()`.

A `Collection` is a `Map` with `first()`, `find()`, `filter()`, `map()`, `some()` and `toArray()`.

## Permissions

`Permissions` holds a set of permissions. Its methods are `has()`, `any()`, `add()`, `remove()`, `toArray()` and `toString()`. `has()` and `any()` are always true for an administrator.

```typescript
import { Permissions } from '@slyng/bot';

const helper = new Permissions('READ_MESSAGES', 'SEND_MESSAGES');
console.log(helper.has('SEND_MESSAGES'), helper.toString());
```

Each permission is one bit. The number is what the HTTP API and the bot API use.

| Name               | Bit | Name                    | Bit |
| ------------------ | --- | ----------------------- | --- |
| `SEND_MESSAGES`    | 0   | `TIMEOUT_MEMBERS`       | 14  |
| `READ_MESSAGES`    | 1   | `MANAGE_CHANNELS`       | 20  |
| `MANAGE_MESSAGES`  | 2   | `MANAGE_ROLES`          | 21  |
| `EMBED_LINKS`      | 3   | `MANAGE_SERVER`         | 22  |
| `ATTACH_FILES`     | 4   | `CREATE_INVITES`        | 23  |
| `ADD_REACTIONS`    | 5   | `KICK_MEMBERS`          | 24  |
| `MENTION_EVERYONE` | 6   | `BAN_MEMBERS`           | 25  |
| `MANAGE_EMOJIS`    | 7   | `MANAGE_INVITES`        | 26  |
| `CREATE_POLLS`     | 8   | `VIEW_REMOVED_MESSAGES` | 27  |
| `CONNECT`          | 10  | `VIEW_AUDIT_LOG`        | 28  |
| `SPEAK`            | 11  | `VIEW_TRASH`            | 29  |
| `MUTE_MEMBERS`     | 12  | `ADMINISTRATOR`         | 30  |
| `DEAFEN_MEMBERS`   | 13  | `HARD_DELETE`           | 31  |
|                    |     | `REVIEW_APPLICATIONS`   | 15  |

## SlyngError

It has a `code`, a `message`, and in `call` the request that failed. The codes are listed under [errors](/bots/limits#errors).

`missing` names the permission that would have allowed it, when it is about one.

## GrantError

A `SlyngError` for what a person, a server or the site didn't allow. `grantCode` has the [code](/specs/bot-grants#errors) and `reason` sometimes has more. [Act for people](/bots/acting-for-people) explains `requestGrant()`, `as()` and grants.

## Calls

These come from `@slyng/bot/voice`. [Sound and video](/bots/voice-and-video) shows how to use them.

| `Call`, from `voiceChannel.join()`                           | What it does                                                                                                     |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `leave(reason)`                                              | Leaves this call, and no other                                                                                   |
| `play(source, options)`                                      | Plays something in this call only. The same as `player.play()`                                                   |
| `pause()`, `resume()`, `seek(ms)`, `stop()`                  | Controls what is on in this call only, [also in a broadcast](/bots/voice-and-video#the-same-in-several-calls)    |
| `playerState`, `position`, `isLive`, `canSeek`, `canPause`   | The same for reading                                                                                             |
| `player`, `broadcast`                                        | The player of this call, and the broadcast it shows or `null`                                                    |
| `channelId`, `isClosed`                                      | Where it is, and whether it is over                                                                              |
| `members`, `code`, `did`, `isConnected`, `undecryptable`     | Who is there, the comparison code, the bot's DID, whether it is connected, and how many frames it had no key for |
| `publishAudio()`                                             | Sends Opus packets. The `Player` does this for you                                                               |
| `publishVideo({ width, height, bitrate, onKeyframeNeeded })` | Sends VP8 frames                                                                                                 |
| Events                                                       | `members`, `code`, `audio`, `video`, `reconnecting`, `reconnected`, `closed`                                     |

| `Player`, from `new Player(call)`                               | What it does                                                                                                               |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `play(source, options)`                                         | Plays a web address, a file, a Node stream, or `{ input }` with ffmpeg arguments                                           |
| `pause()`, `resume()`, `stop()`, `seek(ms)`, `setVolume(level)` | Control it                                                                                                                 |
| `state`, `position`, `duration`, `isLive`, `volume`, `source`   | Where it is                                                                                                                |
| `canSeek`, `canPause`, `isWatched(call)`                        | What works with this source, and whether anyone watches                                                                    |
| Events                                                          | `playing`, `paused`, `buffering`, `seeked`, `sourceChange`, `ended`, `error`, `attached`, `detached`, `viewers`, `control` |

| `Broadcast`, from `new Broadcast()` | What it does                                        |
| ----------------------------------- | --------------------------------------------------- |
| Everything a `Player` has           | For all its calls                                   |
| `attach(call)`                      | Shows it in this call too, from where it is now     |
| `detach(call)`                      | Takes it out of this call. Resolves once it is gone |
| `calls`                             | The calls that get it                               |

The options of `play()` are `width`, `height`, `fps`, `bitrate`, `audioOnly`, `start`, `live`, `rewind` (the most minutes that viewers may go back in a live stream, `0` for not at all), `controls` (the [buttons on the picture](/bots/voice-and-video#buttons-on-the-picture): `pause`, `seek`, `next` and `previous`), `userAgent`, `ffmpeg` (the path of the program), `allowFiles` and `allowLocal`.

| Function                                | What it does                                                                                                        |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `parsePlaylist(textOrAddress, options)` | Reads an `.m3u` list into `{ name, group, logo, url, id }`. Options: `allowLocal`, `maxBytes`, `timeoutMs`, `fetch` |
| `isHls(text)`                           | Whether an `.m3u8` text is a single stream and no list                                                              |
| `createAudioDecoder()`                  | Turns Opus packets into samples. Use one for each person                                                            |
| `isPublicAddress(ip)`                   | Whether an IP address is on the internet                                                                            |

`verifyDashboardLaunch(statement, { site, audience, bot, nonce })` comes from `@slyng/bot/dashboard` and checks [who opened your dashboard](/bots/dashboards#who-opened-it). What it gives back has `profile` and [`friends`](/bots/dashboards#friends) if the person agreed to share them. Its errors are a `LaunchError`.

`verifyIdToken(token, { site, clientId, nonce })` and `verifyLogoutToken(token, { site, clientId })` come from `@slyng/bot/sign-in` and check [who signed in to your website](/bots/sign-in#without-a-library), and who removed it. Their errors are a `SignInError`.

Errors of the player are a `PlayerError` with a [code of their own](/bots/voice-and-video#what-the-player-may-open).
