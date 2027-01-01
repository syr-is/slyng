"""Plain data about servers and messages."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Literal

Status = Literal["online", "idle", "dnd", "invisible"]


@dataclass(slots=True)
class PresenceOptions:
    status: Status = "online"
    custom_status: str | None = None
    custom_emoji: str | None = None


@dataclass(frozen=True, slots=True)
class OwnVoiceState:
    """What the bot says about itself in a call."""

    channel_id: str
    self_mute: bool = False
    self_deaf: bool = False
    has_camera: bool = False
    has_screen: bool = False


@dataclass(slots=True)
class Presence:
    user_id: str
    status: str
    custom_status: str | None
    custom_emoji: str | None


@dataclass(slots=True)
class Emoji:
    id: str
    shortcode: str
    url: str


@dataclass(slots=True)
class Reaction:
    value: str
    """The emoji, or the shortcode of a custom one."""
    count: int
    me: bool
    """Whether the bot is one of them."""
    kind: str | None = None
    image_url: str | None = None


@dataclass(slots=True)
class PollOption:
    id: str
    text: str


@dataclass(slots=True)
class Poll:
    question: str
    options: list[PollOption]
    multiple: bool
    anonymous: bool
    ends_at: datetime | None


@dataclass(slots=True)
class PollCount:
    option: str
    count: int


@dataclass(slots=True)
class PollResults:
    counts: list[PollCount]
    voters: int


@dataclass(slots=True)
class PollVoter:
    user_id: str
    created_at: datetime


@dataclass(slots=True)
class MessageInteraction:
    """The command or button that a message answers."""

    id: str
    name: str
    user_id: str


@dataclass(slots=True)
class Invite:
    code: str
    server_id: str
    created_by: str
    expires_at: datetime | None
    max_uses: int
    uses: int
    label: str | None


@dataclass(slots=True)
class Ban:
    user_id: str
    banned_by: str
    banned_at: datetime
    reason: str | None


@dataclass(slots=True)
class Override:
    """What a role or a person may do differently somewhere. The permissions are numbers."""

    id: str
    server_id: str
    scope_type: str
    scope_id: str | None
    target_type: str
    target_id: str
    allow: str
    deny: str


# What `client.as_(grant)` gives: a bot may not see these places itself.


@dataclass(slots=True)
class ServerInfo:
    id: str
    name: str
    icon_url: str | None
    banner_url: str | None
    description: str | None
    owner_id: str
    member_count: int
    created_at: datetime


@dataclass(slots=True)
class ChannelInfo:
    id: str
    type: str
    name: str | None
    topic: str | None
    server_id: str | None
    category_id: str | None
    position: int
    slow_mode_seconds: int | None
    last_message_at: datetime | None
    created_at: datetime
    other_user_id: str | None
    """The other person, in direct messages."""
    parent_id: str | None


@dataclass(slots=True)
class ThreadInfo:
    id: str
    parent_id: str
    root_message_id: str | None
    name: str
    created_by: str
    message_count: int
    last_message_at: datetime | None
    active_until: datetime


@dataclass(slots=True)
class CategoryInfo:
    id: str
    server_id: str
    name: str
    position: int


@dataclass(slots=True)
class RoleInfo:
    id: str
    server_id: str
    name: str
    color: str | None
    position: int
    permissions_allow: str
    permissions_deny: str
    is_default: bool
