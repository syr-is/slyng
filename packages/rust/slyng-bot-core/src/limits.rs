//! Numbers and lists that every library has to agree on. `src/bin/tables.rs` hands them out, and
//! the constants of the packages are made from that.

/// More rate limits in a row than this and something else is wrong.
pub const ATTEMPTS: u32 = 6;
/// `login` gives up after this many. Once it worked, a bot never does.
pub const LOGIN_ATTEMPTS: u32 = 5;
pub const KEEP_KEYS_MS: f64 = 300_000.;
pub const ASK_AGAIN_MS: f64 = 30_000.;
/// A question to someone is good for 10 minutes.
pub const REQUEST_LASTS_MS: f64 = 600_000.;

/// The ones that hosts use.
pub const LIMITS: &[(&str, &str, u64)] = &[
    ("DEADLINE_MS", "A call may take this long.", 30_000),
    (
        "MAX_MESSAGE_BYTES",
        "The first message holds every channel the bot can read.",
        64 * 1024 * 1024,
    ),
    (
        "HEARTBEAT_MS",
        "How often the bot says that it is still there.",
        30_000,
    ),
    (
        "SILENCE_MS",
        "Nothing at all from the server for this long: the line is dead.",
        75_000,
    ),
    (
        "BACKOFF_MS",
        "The first wait before connecting again. It doubles each time.",
        1_000,
    ),
    (
        "MAX_BACKOFF_MS",
        "The longest wait before connecting again.",
        60_000,
    ),
    (
        "GOODBYE_MS",
        "How long the server gets to say goodbye too.",
        1_000,
    ),
    (
        "MESSAGES_KEPT",
        "Older messages are forgotten, or a busy channel would fill the memory.",
        200,
    ),
    (
        "TYPING_AGAIN_MS",
        "The server hangs up on a bot that says too much at once.",
        3_000,
    ),
    (
        "AUTHOR_WAIT_MS",
        "A message waits at most this long for its author's name.",
        2_000,
    ),
    (
        "LOOK_AGAIN_MS",
        "After failing to look someone up, leave it for a while.",
        60_000,
    ),
    (
        "JUST_JOINED_MS",
        "The server says \"changed\" for someone who joined, too. Only a join is this fresh.",
        120_000,
    ),
    (
        "ANSWERS_KEPT",
        "So many answers to requests wait until somebody asks.",
        500,
    ),
    (
        "ASK_FOR_ANSWER_MS",
        "News can get lost while the bot is away, so it also asks.",
        15_000,
    ),
    (
        "FINISH_UPLOAD_MS",
        "Storage can take a moment to show a file that was just sent.",
        300_000,
    ),
    (
        "UPLOAD_STALLED_MS",
        "Without a byte moving for this long, an upload is given up.",
        60_000,
    ),
];

/// The same bits as in Slyng itself. A test of @slyng/bot keeps the two in step.
pub const PERMISSIONS: &[(&str, u32)] = &[
    ("SEND_MESSAGES", 0),
    ("READ_MESSAGES", 1),
    ("MANAGE_MESSAGES", 2),
    ("EMBED_LINKS", 3),
    ("ATTACH_FILES", 4),
    ("ADD_REACTIONS", 5),
    ("MENTION_EVERYONE", 6),
    ("MANAGE_EMOJIS", 7),
    ("CREATE_POLLS", 8),
    ("CONNECT", 10),
    ("SPEAK", 11),
    ("MUTE_MEMBERS", 12),
    ("DEAFEN_MEMBERS", 13),
    ("TIMEOUT_MEMBERS", 14),
    ("REVIEW_APPLICATIONS", 15),
    ("MANAGE_CHANNELS", 20),
    ("MANAGE_ROLES", 21),
    ("MANAGE_SERVER", 22),
    ("CREATE_INVITES", 23),
    ("KICK_MEMBERS", 24),
    ("BAN_MEMBERS", 25),
    ("MANAGE_INVITES", 26),
    ("VIEW_REMOVED_MESSAGES", 27),
    ("VIEW_AUDIT_LOG", 28),
    ("VIEW_TRASH", 29),
    ("ADMINISTRATOR", 30),
    ("HARD_DELETE", 31),
];

/// What a file is, by the end of its name.
pub const FILE_TYPES: &[(&str, &str)] = &[
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("avif", "image/avif"),
    ("svg", "image/svg+xml"),
    ("mp4", "video/mp4"),
    ("webm", "video/webm"),
    ("mov", "video/quicktime"),
    ("mp3", "audio/mpeg"),
    ("ogg", "audio/ogg"),
    ("opus", "audio/ogg"),
    ("wav", "audio/wav"),
    ("flac", "audio/flac"),
    ("m4a", "audio/mp4"),
    ("pdf", "application/pdf"),
    ("zip", "application/zip"),
    ("json", "application/json"),
    ("txt", "text/plain"),
    ("log", "text/plain"),
    ("md", "text/markdown"),
    ("csv", "text/csv"),
];

/// What a frame of the live connection is called in each library: the field in `bot.proto`, the
/// event in TypeScript, and the types of what a listener gets in Python. Python has the TypeScript
/// name in snake_case. A frame can turn into one of several.
pub const EVENTS: &[(&str, &str, &str)] = &[
    ("ready", "ready", "Client"),
    ("", "reconnecting", "Reconnecting"),
    ("resumed", "resumed", "Resumed"),
    ("", "error", "Exception"),
    ("message_create", "messageCreate", "Message"),
    ("message_update", "messageUpdate", "Message | None, Message"),
    ("message_delete", "messageDelete", "DeletedMessage"),
    ("reaction_add", "messageReactionAdd", "ReactionChange, User"),
    (
        "reaction_remove",
        "messageReactionRemove",
        "ReactionChange, User",
    ),
    ("pin_add", "messagePin", "PinChange"),
    ("pin_remove", "messageUnpin", "PinChange"),
    ("poll_update", "pollUpdate", "PollChange"),
    ("typing_start", "typingStart", "Typing"),
    (
        "thread_update",
        "threadUpdate",
        "ThreadChannel | None, ThreadChannel",
    ),
    ("interaction_create", "interactionCreate", "AnyInteraction"),
    ("grant_update", "grantEnding", "GrantNews"),
    ("grant_update", "grantEnded", "GrantNews"),
    ("channel_create", "channelCreate", "TextChannel"),
    (
        "channel_update",
        "channelUpdate",
        "TextChannel | None, TextChannel",
    ),
    ("channel_delete", "channelDelete", "TextChannel"),
    ("category_create", "categoryCreate", "Category"),
    (
        "category_update",
        "categoryUpdate",
        "Category | None, Category",
    ),
    ("category_delete", "categoryDelete", "DeletedCategory"),
    ("role_create", "roleCreate", "Role"),
    ("role_update", "roleUpdate", "Role | None, Role"),
    ("role_delete", "roleDelete", "Role"),
    ("member_update", "memberJoin", "Member"),
    ("member_update", "memberUpdate", "Member | None, Member"),
    ("member_remove", "memberLeave", "Member"),
    (
        "presence_update",
        "presenceUpdate",
        "Presence | None, Presence",
    ),
    ("user_update", "userUpdate", "User, User"),
    ("user_id_change", "userIdChange", "UserIdChange"),
    (
        "voice_state_update",
        "voiceStateUpdate",
        "VoiceState | None, VoiceState",
    ),
    ("server_create", "serverCreate", "Server"),
    ("server_update", "serverUpdate", "Server | None, Server"),
    ("server_delete", "serverDelete", "Server"),
    ("invites_update", "invitesUpdate", "Server"),
    ("emojis_update", "emojisUpdate", "Server"),
    ("overrides_update", "overridesUpdate", "Server"),
];
