---
title: Bot API
description: Write a bot in any language over gRPC, with the address, sign-in, live connection and every request of the service slyng.bot.v1.Bot.
status: available
since: '1.3'
order: 3
---

The bot API is a gRPC service. If you write TypeScript or JavaScript, use the [bot library](/reference/bot-library), which does all of this for you. For any other language, generate a client from [/bot.proto](/bot.proto). That file has every message with its fields, and it is under the MIT licence.

## Connecting

| What        | Value                                                                |
| ----------- | -------------------------------------------------------------------- |
| Service     | `slyng.bot.v1.Bot`                                                   |
| Address     | The name of the site on port 443, with TLS                           |
| Sign-in     | The metadata `authorization` with `Bot` and the token, on every call |
| Compression | None. The server refuses compressed requests                         |
| Size        | Up to 512 KB for a request                                           |

You can try it with [grpcurl](https://github.com/fullstorydev/grpcurl):

```bash
curl -O https://docs.slyng.gg/bot.proto
grpcurl -proto bot.proto \
  -H "authorization: Bot $SLYNG_TOKEN" \
  chat.example.com:443 slyng.bot.v1.Bot/GetMe
```

A Slyng that runs from source on your own computer takes bots on port 5179 without TLS. Hosts find out how to let bots in under [bots on your site](/hosting/bots).

## The live connection

`Connect` is a stream in both directions. It brings everything the bot may see.

1. Open it and write `hello` within 10 seconds.
2. The server answers with `ready`, which has the bot, its servers, the channels it can read, and a `session_id`. `environment` in it says whether this is the live bot or a [sandbox](/bots/sandboxes), as `GetEnvironment` does.
3. Write `heartbeat` every 30 seconds. After 90 seconds without one, the server hangs up.
4. Count along. Every event has a `sequence` that goes up. Heartbeats have 0.

If the connection breaks, open a new one and put the `session_id` and the last `sequence` you saw in `hello`. Within two minutes the server answers with `resumed` and sends what you missed. If it can't, you get a new `ready`, and some events are lost. It keeps up to 2,000 events or 4 MB.

`disconnected` says why the server ends the connection, and `reconnect` in it says whether to come back. Don't reconnect when it is false, for example because the token was revoked. Otherwise wait a second at first, and longer after each failure.

What you can write on the stream:

| Frame       | What it does                                                                                 |
| ----------- | -------------------------------------------------------------------------------------------- |
| `hello`     | Starts, or goes on after a break                                                             |
| `heartbeat` | Shows that you are still there                                                               |
| `presence`  | Sets the bot's status and the text next to it                                                |
| `typing`    | Shows that the bot is writing in a channel                                                   |
| `voice`     | Tells others that the bot is in a call, and whether it shares a picture. See [calls](#calls) |

What arrives on it:

| About          | Events                                                                                                                                                           |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The connection | `ready`, `heartbeat`, `resumed`, `disconnected`                                                                                                                  |
| Messages       | `message_create`, `message_update`, `message_delete`, `reaction_add`, `reaction_remove`, `pin_add`, `pin_remove`, `poll_update`, `typing_start`, `thread_update` |
| Channels       | `channel_create`, `channel_update`, `channel_delete`, `category_create`, `category_update`, `category_delete`                                                    |
| Roles          | `role_create`, `role_update`, `role_delete`, `overrides_update`                                                                                                  |
| People         | `member_update` (also for someone who joined), `member_remove`, `presence_update`, `user_update`                                                                 |
| Servers        | `server_create` when the bot was added, `server_update`, `server_delete`, `invites_update`, `emojis_update`                                                      |
| Calls          | `voice_state_update`                                                                                                                                             |
| Commands       | `interaction_create`                                                                                                                                             |
| Grants         | `grant_update`, with the answer to a request, or when a grant is about to end or has ended                                                                       |

If a bot did something for a person, the frame also has `via_bot` with the DID of that bot, and so does a message that it sent.

`user_id_change` says that someone's account has a [new ID](/roadmap/post-quantum-migration), with `from` and `to`. Rename whatever you keep about them. If it is the bot's own ID, the server ends the stream with `disconnected` and `reconnect` set, and the token goes on working.

## Requests

Apart from `Connect`, each of these takes one message and gives one back.

### The bot and other people

| Request              | What it does                                 |
| -------------------- | -------------------------------------------- |
| `GetMe`              | The bot itself                               |
| `GetUser`            | Someone's profile                            |
| `OpenDirectMessage`  | The conversation with someone, new if needed |
| `ListDirectMessages` | The bot's conversations                      |

### Servers, channels and categories

| Request                                                                              | What it does              |
| ------------------------------------------------------------------------------------ | ------------------------- |
| `ListServers`, `GetServer`, `UpdateServer`, `LeaveServer`                            | The servers the bot is in |
| `ListChannels`, `CreateChannel`, `UpdateChannel`, `DeleteChannel`, `ReorderChannels` | Channels                  |
| `ListCategories`, `CreateCategory`, `UpdateCategory`, `DeleteCategory`               | Categories                |
| `ListInvites`, `CreateInvite`, `DeleteInvite`                                        | Invites                   |
| `ListEmojis`                                                                         | The server's own emoji    |

### Messages

| Request                                        | What it does                     |
| ---------------------------------------------- | -------------------------------- |
| `ListMessages`, `GetMessage`, `SearchMessages` | Read messages                    |
| `SendMessage`, `EditMessage`, `DeleteMessage`  | Write, change and delete         |
| `PurgeMessages`                                | Delete someone's recent messages |
| `AddReaction`, `RemoveReaction`                | The bot's reactions              |
| `ListPins`, `PinMessage`, `UnpinMessage`       | Pinned messages                  |
| `CreatePoll`, `EndPoll`, `ListPollVoters`      | Polls                            |
| `ListThreads`, `CreateThread`, `UpdateThread`  | Threads                          |
| `StartUpload`, `FinishUpload`                  | Files, see below                 |

### Members and roles

| Request                                               | What it does                                  |
| ----------------------------------------------------- | --------------------------------------------- |
| `ListMembers`, `KickMember`                           | Members                                       |
| `BanMember`, `UnbanMember`, `ListBans`                | Bans                                          |
| `TimeoutMember`, `RemoveTimeout`                      | Timeouts                                      |
| `ListRoles`, `CreateRole`, `UpdateRole`, `DeleteRole` | Roles                                         |
| `AddMemberRole`, `RemoveMemberRole`                   | Someone's roles                               |
| `GetMyPermissions`                                    | What the bot may do, in a server or a channel |
| `ListOverrides`, `SetOverride`, `DeleteOverride`      | Permissions for one channel or category       |

### Commands and interactions

| Request                                                              | What it does                                                                                    |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `SetCommands`, `ListCommands`                                        | Replaces or lists the commands of one server, or without `server_id` those that work everywhere |
| `RespondToInteraction`                                               | The first answer, within 3 seconds                                                              |
| `SendFollowUp`, `EditInteractionMessage`, `DeleteInteractionMessage` | Everything after it, for up to 15 minutes                                                       |

### Acting for people

| Request                   | What it does                                                                 |
| ------------------------- | ---------------------------------------------------------------------------- |
| `GetKey`                  | The bot's own key, if it has one, and the address of the site for signatures |
| `StartKey`, `RegisterKey` | Registers the first key, with a proof over the `challenge` from `StartKey`   |
| `RequestGrant`            | Asks someone. Gives the address of the page where they answer                |
| `GetGrantAnswer`          | The answer, if the bot missed `grant_update`. Empty while there is none      |
| `VotePoll`                | Votes in a poll, or takes the vote back with an empty list                   |

A call that is done for someone carries the signed action in the metadata `slyng-action-bin`. The request itself stays the same. The site works out what the request does and refuses it if the signature says anything else. What can be done for someone, and what exactly is signed, is in [bot grants](/specs/bot-grants#abilities) and in [signed actions](/specs/signed-actions#what-the-body-is).

### Calls

| Request           | What it does                                                        |
| ----------------- | ------------------------------------------------------------------- |
| `GetVoiceToken`   | Swaps a public key for a way into the call. It works for one minute |
| `ListVoiceStates` | Who is in which call                                                |

A bot can be in several calls. In a `voice` frame, `in_call` says that the bot is in this call beside its others, or with `false` that it left this one. Without `in_call`, it leaves the call before, and without a `channel_id` it leaves all. They belong to the stream they were sent on, and end with it. `voice_state_update` with the action `leave` names the call that was left.

Past the [limit](/bots/limits#calls), `GetVoiceToken` fails with `ALREADY_EXISTS`, and the metadata has `error-code` with `too_many_calls`.

The media goes through LiveKit and is end-to-end encrypted. To join from another language, you have to follow [call keys](/specs/call-keys).

`GetVoiceToken` also needs `pq_key_hash`, the hash of the bot's ML-KEM key. Bots made with an older `@slyng/bot` have to update it before they can join calls. See [Post-quantum keys](/specs/post-quantum#calls).

## Sending a file

1. Call `StartUpload` with the name, type and size. You get an address.
2. `PUT` the bytes to that address, with the same type as `content-type`.
3. Call `FinishUpload`. If it fails with `UNAVAILABLE`, the storage isn't done yet, so try again after a moment. The attachment you get goes into `SendMessage`.

## Errors

Errors are the usual codes of gRPC, with a message that explains them.

| Code                 | Reason                                                                         |
| -------------------- | ------------------------------------------------------------------------------ |
| `INVALID_ARGUMENT`   | Something in the request isn't right                                           |
| `UNAUTHENTICATED`    | The token is missing, wrong or revoked                                         |
| `PERMISSION_DENIED`  | The bot isn't allowed to do this                                               |
| `NOT_FOUND`          | It doesn't exist, or the bot can't see it                                      |
| `ALREADY_EXISTS`     | It exists already, or something else is in the way                             |
| `RESOURCE_EXHAUSTED` | Too much at once. The metadata `retry-after-ms` says how long to wait          |
| `UNAVAILABLE`        | The server can't answer right now                                              |
| `DEADLINE_EXCEEDED`  | It took too long                                                               |
| `INTERNAL`           | Something went wrong on the server                                             |
| `UNIMPLEMENTED`      | This server has no such request. It may be older than your copy of `bot.proto` |

When a permission is missing, the metadata of the error has its name in `missing-permission`, such as `BAN_MEMBERS`. `SetMemberMute` and `SetMemberDeaf` are for the calls of a server. `Command` has `bot_permissions`, the permissions the bot needs for it as a number written as text.

When a call for a person is refused, `slyng-error` has one of the [codes for grants](/specs/bot-grants#errors), such as `grant_revoked`.

If you send a message and get `UNAVAILABLE` or `DEADLINE_EXCEEDED`, it may have arrived all the same. The numbers for all limits are in [limits and errors](/bots/limits).
