---
title: WebSocket
description: How to connect to Slyng's WebSocket, how messages on it are packed, and every operation with its direction and what it carries.
status: available
since: '1.0'
order: 5
---

The apps use a WebSocket to hear about new messages, calls and changes as they happen, and to tell the server about typing, presence and calls. Everything else goes over the [HTTP API](/reference/http-api). Bots have [a connection of their own](/reference/bot-api).

This page describes Slyng 1.3. The WebSocket was made for the Slyng apps, and it can change with any release. Ignore operations and fields that you don't know.

## Connecting

The address is `wss://` with the name of the site and `/ws`, for example `wss://chat.example.com/ws`.

What the server sends is JSON with a number that says what it is, `op`, and what it carries, `d`:

```json
{ "op": 22, "d": { "id": "message:9a0b3c", "channel_id": "channel:8f2k1x" } }
```

What you send has the same two fields inside an envelope:

```json
{ "event": "message", "data": { "op": 2, "d": null } }
```

Then:

1. Say who you are with `IDENTIFY`. A browser that has the session cookie is signed in when it connects and can leave this out.
2. The server answers with `READY`. If `d` has an `error`, signing in failed, with `invalid_session`, `session_expired` or `auth_failed`.
3. Send `SUBSCRIBE` with the servers and channels you want to follow. The server answers with the ones you may read.

```typescript
const socket = new WebSocket('wss://chat.example.com/ws');
const send = (op: number, d: unknown) =>
	socket.send(JSON.stringify({ event: 'message', data: { op, d } }));

socket.onopen = () => {
	send(1, { token: process.env.SLYNG_SESSION });
	send(3, { channel_ids: ['server:chess', 'channel:8f2k1x'] });
};
socket.onmessage = ({ data }) => {
	const { op, d } = JSON.parse(String(data));
	if (op === 20) console.log(`${d.sender_id}: ${d.content}`);
};
```

The server drops anything it can't read and keeps the connection open, so a mistake in what you send shows up as silence. There is no way to get events you missed while you were away. After connecting again, subscribe again and fetch what you show over the HTTP API.

## What you can send

| Op  | Name                 | Carries                                                                                                                      |
| --- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 1   | `IDENTIFY`           | `token`: the ID of your session, or `Bot` and a bot's token                                                                  |
| 2   | `HEARTBEAT`          | `null`. The server answers with `HEARTBEAT_ACK`                                                                              |
| 3   | `SUBSCRIBE`          | `channel_ids`: IDs of channels and servers. They are added to the ones you have                                              |
| 4   | `UNSUBSCRIBE`        | `channel_ids`                                                                                                                |
| 5   | `TYPING_START`       | `channel_id`, which you have to be subscribed to                                                                             |
| 6   | `PRESENCE_UPDATE`    | `status` (`online`, `idle`, `dnd` or `invisible`), `custom_status`, `custom_emoji`. An empty text clears it                  |
| 7   | `VOICE_STATE_UPDATE` | `channel_id`, or `null` to leave the call. Also `self_mute`, `self_deaf`, `has_camera`, `has_screen`, and `in_call` for bots |
| 50  | `WATCH_PROFILES`     | `profiles`: a list of `did` and `instance_url`. You hear when one of these profiles changes                                  |
| 51  | `UNWATCH_PROFILES`   | `dids`. Without it, you stop watching all of them                                                                            |

`VOICE_STATE_UPDATE` tells others that you are in a call. The sound and the picture go through LiveKit, as described in [call keys](/specs/call-keys).

A person is in one call at a time, so joining one leaves the one before, also if that was in another window. A bot can be in several. With `in_call` set to `true` it is in this call beside its others, and with `false` it leaves this one. Without `in_call`, joining leaves the call before, as for people. `null` as the `channel_id` leaves all calls that this connection joined. The server ignores `in_call` from people.

## What the server sends

Whether you get an event depends on what it is about. News of a channel goes to everyone who subscribed to that channel, and news of a server to everyone who subscribed to the server. News of your own account goes to all your connections without subscribing.

### Connection

| Op  | Name            | Carries                                                                                  |
| --- | --------------- | ---------------------------------------------------------------------------------------- |
| 10  | `READY`         | `user_id` and `presences`, or `error`                                                    |
| 11  | `HEARTBEAT_ACK` | `null`                                                                                   |
| 64  | `SESSION_ENDED` | `reason`. The session was ended from elsewhere, and the socket closes with the code 4001 |
| 70  | `SUBSCRIBED`    | `channel_ids`: the ones you now follow. Any you asked for that are missing were refused  |

### Messages

| Op  | Name                     | Carries                                                                                                                                              |
| --- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 20  | `MESSAGE_CREATE`         | The message                                                                                                                                          |
| 21  | `MESSAGE_UPDATE`         | The message as it is now                                                                                                                             |
| 22  | `MESSAGE_DELETE`         | `id`, `channel_id`                                                                                                                                   |
| 25  | `TYPING_START_BROADCAST` | `channel_id`, `user_id`                                                                                                                              |
| 40  | `REACTION_ADD`           | `channel_id`, `message_id`, `user_id`, `kind`, `value`, and `image_url` for a custom emoji                                                           |
| 41  | `REACTION_REMOVE`        | `channel_id`, `message_id`, `user_id`, `value`                                                                                                       |
| 42  | `PIN_ADD`                | `message_id`, `channel_id`, `pinned_by`, `pinned_at`                                                                                                 |
| 43  | `PIN_REMOVE`             | `message_id`, `channel_id`                                                                                                                           |
| 60  | `MENTION_ADD`            | You were mentioned: `message`, `channel_id`, `channel_name`, `server_id`                                                                             |
| 63  | `POLL_UPDATE`            | `channel_id`, `message_id`, and `poll_results` after a vote or `ends_at` when it ended early. Your own connections also get your vote in `poll_mine` |
| 67  | `THREAD_UPDATE`          | `thread`, and `sender_id` when it changed because of a message                                                                                       |

### Servers

| Op  | Name                         | Carries                                                                  |
| --- | ---------------------------- | ------------------------------------------------------------------------ |
| 28  | `CHANNEL_CREATE`             | The channel                                                              |
| 29  | `CHANNEL_DELETE`             | `id`, `server_id`                                                        |
| 30  | `CHANNEL_UPDATE`             | The channel                                                              |
| 31  | `MEMBER_UPDATE`              | The member, or only the fields that changed. Also for someone who joined |
| 32  | `MEMBER_REMOVE`              | `server_id`, `user_id`                                                   |
| 33  | `ROLE_CREATE`                | The role                                                                 |
| 34  | `ROLE_UPDATE`                | The role                                                                 |
| 35  | `ROLE_DELETE`                | `id`, `server_id`                                                        |
| 37  | `SERVER_UPDATE`              | The server                                                               |
| 38  | `SERVER_DELETE`              | `id`                                                                     |
| 44  | `AUDIT_LOG_APPEND`           | A new entry of the audit log                                             |
| 45  | `PERMISSION_OVERRIDE_UPDATE` | `server_id`, `scope_type`, `scope_id`, `target_type`, `target_id`        |
| 46  | `CATEGORY_CREATE`            | The category                                                             |
| 47  | `CATEGORY_UPDATE`            | The category                                                             |
| 48  | `CATEGORY_DELETE`            | `id`, `server_id`                                                        |
| 59  | `SERVER_EMOJI_UPDATE`        | `server_id`. Fetch the emoji again                                       |
| 61  | `INVITE_UPDATE`              | `server_id`. Fetch the invites again                                     |
| 62  | `REPORT_UPDATE`              | `server_id`. Fetch the reports again                                     |
| 68  | `INTEGRATIONS_UPDATE`        | `server_id` when its webhooks changed, or nothing when your own bots did |

### People and calls

| Op  | Name                           | Carries                                                                                                  |
| --- | ------------------------------ | -------------------------------------------------------------------------------------------------------- |
| 26  | `PRESENCE_UPDATE_BROADCAST`    | `user_id`, `status`, `custom_status`, `custom_emoji`. Someone invisible looks offline                    |
| 36  | `VOICE_STATE_UPDATE_BROADCAST` | See below                                                                                                |
| 52  | `PROFILE_UPDATE`               | `did` of someone whose profile changed, or the ID of a webhook                                           |
| 53  | `FRIEND_REQUEST_RECEIVE`       | `from`, `created_at`, `instance_url`                                                                     |
| 54  | `FRIEND_REQUEST_UPDATE`        | `pair` with the two people as `a` and `b`, `status`, `by`, and sometimes `created_at` and `instance_url` |
| 55  | `BLOCK_UPDATE`                 | `target`, `blocked`, `instance_url`                                                                      |
| 56  | `IGNORE_UPDATE`                | `target`, `ignored`, `instance_url`                                                                      |
| 89  | `BLOCKED_BY_UPDATE`            | Someone blocked you, or ended that: `by`, `blocked`, `instance_url`                                      |
| 90  | `CLOSE_FRIEND_UPDATE`          | Your list of close friends changed: `target`, `close`. The friend gets nothing                           |
| 91  | `FOLLOW_UPDATE`                | You followed someone or stopped: `target`, `following`, `provider_url`                                   |
| 57  | `DM_POLICY_UPDATE`             | `allow_dms`, `allow_friend_requests`                                                                     |

`BOT_LIST_UPDATE`, number 77, has no content. The public list of bots changed, so fetch it again if you show it. In calls, `server_mute` and `server_deaf` say that a moderator muted or deafened someone.

`VOICE_STATE_UPDATE_BROADCAST` has an `action`:

- `join` and `state_update` carry `user_id`, `channel_id`, `self_mute`, `self_deaf`, `has_camera` and `has_screen`. With `join`, `started` is true for the first person in the call.
- A bot that joins a call while it is in another arrives as `state_update` with `joined` set to `true`. After it leaves one, a `state_update` follows for each call it still has on that server. Apps from before 1.4 then show it in the right places.
- `leave` carries `user_id`, and in `channel_id` the call that was left. Servers from before 1.4 send `null` there.
- `channel_users` goes to someone who has joined, with everyone who is there in `users`.

### Conversations and your account

| Op  | Name                    | Carries                                                                                      |
| --- | ----------------------- | -------------------------------------------------------------------------------------------- |
| 58  | `DM_CHANNEL_CREATE`     | The conversation                                                                             |
| 65  | `NOTIFICATION_SETTINGS` | Your notification settings, changed on another device                                        |
| 66  | `GROUP_UPDATE`          | `channel_id`, and `removed` if you are no longer in the group                                |
| 69  | `ENCRYPTION_UPDATE`     | `did` of someone whose devices changed, or `channel_id` of a conversation whose keys changed |
| 71  | `TRANSFER_UPDATE`       | The state of your export or import                                                           |
| 72  | `DM_REQUEST_UPDATE`     | `channel_id`, and `state`: `request`, `accepted` or `declined`                               |

### Posts and public servers

| Op  | Name                 | Carries                                                                                                         |
| --- | -------------------- | --------------------------------------------------------------------------------------------------------------- |
| 92  | `FEED_UPDATE`        | A public post is new, changed or gone: `did`, `local_id`, `kind` and `tags`. Goes to everyone who is connected  |
| 93  | `POST_MENTION`       | Someone mentioned you in a post: `post`, `created_at`                                                           |
| 94  | `SERVER_LIST_UPDATE` | Nothing. The public list of servers changed, so fetch it again                                                  |
| 95  | `APPLICATION_UPDATE` | `application` and `server_name`. To those who may review it, and without `decided_by` to the person who applied |
| 96  | `SITE_REPORT_UPDATE` | Nothing. Only to admins of the site. Fetch the reports again                                                    |

### Commands and buttons

| Op  | Name                 | Carries                                                                                                                                                                                      |
| --- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 73  | `INTERACTION_CREATE` | The interaction. Only the bot it is for gets it                                                                                                                                              |
| 74  | `INTERACTION_UPDATE` | `id`, `channel_id` and `status`: `answered`, `deferred`, `failed`, `form`, `choices`, `private` or `private_deleted`. The last four carry a `form`, `choices`, a `message` or a `message_id` |
| 75  | `COMMANDS_UPDATE`    | `server_id` or `channel_id`. Fetch the commands again                                                                                                                                        |

| No. | Name                 | Members                                                                                                               |
| --- | -------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 81  | `DASHBOARD_CHANNEL`  | A channel with the type `dashboard` that is new or changed. Its end is still `CHANNEL_DELETE`                         |
| 82  | `DASHBOARD_UPDATE`   | `bot_did`. Its [dashboard](/specs/dashboards), or what you share with it, changed. Fetch the dashboards again         |
| 83  | `CONNECTIONS_UPDATE` | Nothing. The bots and websites you approved changed. Fetch `/connections` again                                       |
| 84  | `GRANT_UPDATE`       | Only to a bot. `state` is `granted`, `refused`, `ending` or `ended`, with the grant or request it is about            |
| 88  | `CONVERSATION_BOTS`  | `channel_id`. Somebody in this direct message let a bot read along, or ended that. Fetch `/channels/{channelId}/bots` |

If a [bot did something for a person](/specs/bot-grants), the event has `via_bot` with the bot's DID, next to `op` and `d`. Messages keep it in their own `via_bot`.

Apps from before 1.4 don't know dashboard channels. So `CHANNEL_CREATE` and `CHANNEL_UPDATE` never carry one, and `GET /servers/{serverId}/channels` leaves them out unless you add `?dashboards=true`.

Numbers that aren't in these tables aren't used.
