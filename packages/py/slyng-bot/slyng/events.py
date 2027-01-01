"""What listeners get."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Literal

from ._tables import GrantErrorCode
from .data import PollResults
from .models import Message, Server, TextChannel, User


@dataclass(frozen=True, slots=True)
class Reconnecting:
    attempt: int
    delay: float
    """Seconds until then."""


@dataclass(frozen=True, slots=True)
class BotEnvironment:
    """Which side of a bot the token is for."""

    kind: Literal["production", "sandbox"]
    name: str | None
    """The name of the sandbox."""


@dataclass(frozen=True, slots=True)
class Resumed:
    missed: bool
    """Whether some events were lost in between."""


@dataclass(frozen=True, slots=True)
class DeletedMessage:
    id: str
    channel: TextChannel
    message: Message | None
    """What it was, if the bot remembers it."""


@dataclass(frozen=True, slots=True)
class ReactionChange:
    message_id: str
    channel: TextChannel
    message: Message | None
    """The message, if the bot remembers it. ``channel.messages.fetch()`` gets it otherwise."""
    value: str
    """The emoji, or the shortcode of a custom one."""
    kind: str | None
    image_url: str | None
    via_bot: str | None
    """The bot that did it for that person, if it was one."""


@dataclass(frozen=True, slots=True)
class PinChange:
    message_id: str
    channel: TextChannel
    message: Message | None
    pinned_by: str | None
    via_bot: str | None
    """The bot that did it for that person, if it was one."""


@dataclass(frozen=True, slots=True)
class PollChange:
    message_id: str
    channel: TextChannel
    message: Message | None
    results: PollResults | None
    ends_at: datetime | None


@dataclass(frozen=True, slots=True)
class Typing:
    channel: TextChannel
    user: User


@dataclass(frozen=True, slots=True)
class DeletedCategory:
    id: str
    server: Server


@dataclass(frozen=True, slots=True)
class UserIdChange:
    """Someone's account got a new ID. Rename whatever you keep about them."""

    old_id: str
    user: User


@dataclass(frozen=True, slots=True)
class GrantNews:
    grant_id: str
    code: GrantErrorCode | None = None
    """``grant_revoked`` or ``grant_expired``, once it has ended."""
    expires_at: datetime | None = None
    """When it will end."""
