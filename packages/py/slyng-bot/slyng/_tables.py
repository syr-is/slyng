# Made from packages/rust/slyng-bot-core by codegen/build.mjs.
from enum import IntFlag
from typing import Final, Literal

DEADLINE_MS: Final = 30_000
"""A call may take this long."""
MAX_MESSAGE_BYTES: Final = 67_108_864
"""The first message holds every channel the bot can read."""
HEARTBEAT_MS: Final = 30_000
"""How often the bot says that it is still there."""
SILENCE_MS: Final = 75_000
"""Nothing at all from the server for this long: the line is dead."""
BACKOFF_MS: Final = 1_000
"""The first wait before connecting again. It doubles each time."""
MAX_BACKOFF_MS: Final = 60_000
"""The longest wait before connecting again."""
GOODBYE_MS: Final = 1_000
"""How long the server gets to say goodbye too."""
MESSAGES_KEPT: Final = 200
"""Older messages are forgotten, or a busy channel would fill the memory."""
TYPING_AGAIN_MS: Final = 3_000
"""The server hangs up on a bot that says too much at once."""
AUTHOR_WAIT_MS: Final = 2_000
"""A message waits at most this long for its author's name."""
LOOK_AGAIN_MS: Final = 60_000
"""After failing to look someone up, leave it for a while."""
JUST_JOINED_MS: Final = 120_000
"""The server says 'changed' for someone who joined, too. Only a join is this fresh."""
ANSWERS_KEPT: Final = 500
"""So many answers to requests wait until somebody asks."""
ASK_FOR_ANSWER_MS: Final = 15_000
"""News can get lost while the bot is away, so it also asks."""
FINISH_UPLOAD_MS: Final = 300_000
"""Storage can take a moment to show a file that was just sent."""
UPLOAD_STALLED_MS: Final = 60_000
"""Without a byte moving for this long, an upload is given up."""

FILE_TYPES: Final[dict[str, str]] = {
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "gif": "image/gif",
    "webp": "image/webp",
    "avif": "image/avif",
    "svg": "image/svg+xml",
    "mp4": "video/mp4",
    "webm": "video/webm",
    "mov": "video/quicktime",
    "mp3": "audio/mpeg",
    "ogg": "audio/ogg",
    "opus": "audio/ogg",
    "wav": "audio/wav",
    "flac": "audio/flac",
    "m4a": "audio/mp4",
    "pdf": "application/pdf",
    "zip": "application/zip",
    "json": "application/json",
    "txt": "text/plain",
    "log": "text/plain",
    "md": "text/markdown",
    "csv": "text/csv",
}
"""What a file is, by the end of its name."""


class Permissions(IntFlag):
    """A set of permissions, with the same bits as in Slyng itself.

    Put some together with ``|``. ``allows()`` also knows that an administrator has every one.
    """

    SEND_MESSAGES = 1 << 0
    READ_MESSAGES = 1 << 1
    MANAGE_MESSAGES = 1 << 2
    EMBED_LINKS = 1 << 3
    ATTACH_FILES = 1 << 4
    ADD_REACTIONS = 1 << 5
    MENTION_EVERYONE = 1 << 6
    MANAGE_EMOJIS = 1 << 7
    CREATE_POLLS = 1 << 8
    CONNECT = 1 << 10
    SPEAK = 1 << 11
    MUTE_MEMBERS = 1 << 12
    DEAFEN_MEMBERS = 1 << 13
    TIMEOUT_MEMBERS = 1 << 14
    REVIEW_APPLICATIONS = 1 << 15
    MANAGE_CHANNELS = 1 << 20
    MANAGE_ROLES = 1 << 21
    MANAGE_SERVER = 1 << 22
    CREATE_INVITES = 1 << 23
    KICK_MEMBERS = 1 << 24
    BAN_MEMBERS = 1 << 25
    MANAGE_INVITES = 1 << 26
    VIEW_REMOVED_MESSAGES = 1 << 27
    VIEW_AUDIT_LOG = 1 << 28
    VIEW_TRASH = 1 << 29
    ADMINISTRATOR = 1 << 30
    HARD_DELETE = 1 << 31

    def allows(self, *wanted: "Permissions") -> bool:
        """Whether all of these are in it. An administrator has every one."""
        return bool(self & Permissions.ADMINISTRATOR) or all(one in self for one in wanted)

    def allows_any(self, *wanted: "Permissions") -> bool:
        """Whether at least one of these is in it."""
        return bool(self & Permissions.ADMINISTRATOR) or any(self & one for one in wanted)

    def names(self) -> list[str]:
        """The names of the permissions in it."""
        return [flag.name for flag in Permissions if flag in self and flag.name]


Ability = Literal[
    "servers.read",
    "messages.send",
    "reactions.*",
    "threads.manage",
    "messages.read",
    "dms.read",
    "dms.send",
    "messages.moderate",
    "members.moderate",
    "servers.manage",
]
"""What a bot can ask for."""

GrantErrorCode = Literal[
    "grant_revoked",
    "grant_expired",
    "grant_not_found",
    "grant_wrong_site",
    "ability_missing",
    "person_not_allowed",
    "server_not_allowed",
    "status_unknown",
    "request_refused",
    "action_invalid",
    "action_repeated",
]
"""Why something can't be done for a person."""
