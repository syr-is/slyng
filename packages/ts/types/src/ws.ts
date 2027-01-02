/**
 * WebSocket opcodes.
 *
 * The numeric values match `packages/rust/slyng-types/src/ws.rs::WsOp`.
 * The dictionary form is preserved here (uppercase keys) because the
 * existing UI / app-core / api code addresses ops as `WsOp.MESSAGE_CREATE`
 * etc. Wire format stays `{ op: number, d: payload }`; the typed payload
 * shapes live in `./generated.ts`.
 */
export const WsOp = {
	IDENTIFY: 1,
	HEARTBEAT: 2,
	SUBSCRIBE: 3,
	UNSUBSCRIBE: 4,
	TYPING_START: 5,
	PRESENCE_UPDATE: 6,
	VOICE_STATE_UPDATE: 7,

	READY: 10,
	HEARTBEAT_ACK: 11,
	MESSAGE_CREATE: 20,
	MESSAGE_UPDATE: 21,
	MESSAGE_DELETE: 22,
	TYPING_START_BROADCAST: 25,
	PRESENCE_UPDATE_BROADCAST: 26,
	CHANNEL_CREATE: 28,
	CHANNEL_DELETE: 29,
	CHANNEL_UPDATE: 30,
	MEMBER_UPDATE: 31,
	MEMBER_REMOVE: 32,
	ROLE_CREATE: 33,
	ROLE_UPDATE: 34,
	ROLE_DELETE: 35,
	VOICE_STATE_UPDATE_BROADCAST: 36,
	SERVER_UPDATE: 37,
	SERVER_DELETE: 38,
	REACTION_ADD: 40,
	REACTION_REMOVE: 41,
	PIN_ADD: 42,
	PIN_REMOVE: 43,
	AUDIT_LOG_APPEND: 44,
	PERMISSION_OVERRIDE_UPDATE: 45,
	CATEGORY_CREATE: 46,
	CATEGORY_UPDATE: 47,
	CATEGORY_DELETE: 48,

	WATCH_PROFILES: 50,
	UNWATCH_PROFILES: 51,
	PROFILE_UPDATE: 52,

	FRIEND_REQUEST_RECEIVE: 53,
	FRIEND_REQUEST_UPDATE: 54,
	BLOCK_UPDATE: 55,
	IGNORE_UPDATE: 56,
	DM_POLICY_UPDATE: 57,
	DM_CHANNEL_CREATE: 58,

	/** A server's custom emoji/sticker/gif set changed — members re-fetch it. */
	SERVER_EMOJI_UPDATE: 59,

	/** The recipient was mentioned in a message — drives the mention inbox + count. */
	MENTION_ADD: 60,

	/**
	 * A server's invite set changed (created, edited, or revoked) — holders of
	 * MANAGE_INVITES re-fetch the list.
	 *
	 * Carries `{ server_id }` and nothing else, deliberately. `emitToServer`
	 * reaches every member of the server, and an invite code is a credential:
	 * putting the row on the wire would hand it to members who cannot read
	 * `GET /servers/:id/invites`. Recipients re-fetch through the
	 * permission-gated route instead, exactly like `SERVER_EMOJI_UPDATE`.
	 */
	INVITE_UPDATE: 61,

	/**
	 * A server's report queue changed. Carries only `{ server_id }`: every
	 * member receives it, and who reported whom is for moderators alone.
	 */
	REPORT_UPDATE: 62,

	/** Votes changed, or a poll was ended early. Never says who voted. */
	POLL_UPDATE: 63,

	/** This sign-in was ended from elsewhere, for example by a password change. */
	SESSION_ENDED: 64,

	/** Your own notification settings changed on another device. */
	NOTIFICATION_SETTINGS: 65,

	/** A group changed, or (`removed`) you are no longer in it. */
	GROUP_UPDATE: 66,

	/** A thread was started, renamed, archived, or got a message. */
	THREAD_UPDATE: 67,

	/** A server's webhooks, or your bots, changed. Says nothing more: fetch them again. */
	INTEGRATIONS_UPDATE: 68,

	/** Someone's devices (`did`) or a conversation's keys (`channel_id`) changed. */
	ENCRYPTION_UPDATE: 69,

	/** From here on this socket gets everything in these channels (`channel_ids`). */
	SUBSCRIBED: 70,

	/** News of your own export or import: a whole `Transfer`. */
	TRANSFER_UPDATE: 71,

	/** A message request was accepted, declined or arrived: `{ channel_id, state }`. */
	DM_REQUEST_UPDATE: 72,

	/** Someone used a bot's command, button, menu or form. Only to that bot. */
	INTERACTION_CREATE: 73,

	/** What became of an interaction: an `InteractionUpdate`, only to whoever used it. */
	INTERACTION_UPDATE: 74,

	/** Which commands there are changed: fetch them again. */
	COMMANDS_UPDATE: 75,

	/** Someone has a new ID, an `IdentityChanged`. Goes to everyone who is connected. */
	IDENTITY_CHANGED: 76,

	/** The site's list of bots changed: fetch it again. Goes to everyone who is connected. */
	BOT_LIST_UPDATE: 77,

	/**
	 * A dashboard channel was added or changed: the whole `Channel`. Not
	 * CHANNEL_CREATE or CHANNEL_UPDATE, as apps before 1.4 can't read that kind.
	 */
	DASHBOARD_CHANNEL: 81,

	/** A bot's dashboard changed, or what you agreed to share with it: `{ bot_did }`. */
	DASHBOARD_UPDATE: 82,

	/** The bots, websites and devices you approved changed: fetch them again. Only to that person. */
	CONNECTIONS_UPDATE: 83,

	/** News of a grant or a request, a `GrantUpdate`. Only to the bot it is about. */
	GRANT_UPDATE: 84,

	/** Which bots read along in a direct message or group changed: `{ channel_id }`, to its people. */
	CONVERSATION_BOTS: 88,

	/** Someone blocked you, or ended that: a `BlockedByUpdate`. Your own blocks are BLOCK_UPDATE. */
	BLOCKED_BY_UPDATE: 89,

	/** Your list of close friends changed: a `CloseFriendUpdate`. */
	CLOSE_FRIEND_UPDATE: 90,

	/** You followed someone, or stopped: a `FollowUpdate`. */
	FOLLOW_UPDATE: 91,

	/** A public post is new, changed or gone: a `FeedUpdate`. Goes to everyone who is connected. */
	FEED_UPDATE: 92,

	/** Someone mentioned you in a post: a `PostMention`. */
	POST_MENTION: 93,

	/** The public list of servers changed: fetch it again. Goes to everyone who is connected. */
	SERVER_LIST_UPDATE: 94,

	/** News of an application to join a server: an `ApplicationUpdate`. */
	APPLICATION_UPDATE: 95,

	/** Reports to the admins of the site changed: fetch them again. Only to them. */
	SITE_REPORT_UPDATE: 96
} as const;
