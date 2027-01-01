"""What can go wrong."""

from __future__ import annotations

from typing import Any, Literal

from ._tables import GrantErrorCode

__all__ = [
    "GrantError",
    "GrantErrorCode",
    "PlayerError",
    "PlayerErrorCode",
    "SlyngError",
    "SlyngErrorCode",
]

SlyngErrorCode = Literal[
    # Before or while connecting
    "bad_token",
    "wrong_environment",
    "insecure_url",
    "bad_url",
    "no_bot_api",
    "not_ready",
    "destroyed",
    # Answers from the server
    "invalid",
    "forbidden",
    "not_found",
    "conflict",
    "rate_limited",
    "too_many_calls",
    "unavailable",
    "timeout",
    "server_error",
    # From this package
    "already_answered",
    "not_answered",
    "upload_failed",
    "no_key",
    "bad_key",
    # The package slyng-bot-media isn't there, or is of another version
    "voice_unavailable",
]
"""What went wrong, for telling errors apart in code."""

PlayerErrorCode = Literal[
    # ffmpeg isn't installed
    "ffmpeg_missing",
    # This ffmpeg can't make one of the formats
    "encoder_missing",
    # The rules in the options don't allow this source
    "source_refused",
    # It couldn't be opened, or broke off for good
    "source_failed",
    # These subtitles are pictures
    "subtitles_not_text",
    # More pictures, sound tracks or subtitles than one stream can have
    "too_many_tracks",
    # Only files and recordings with a known length can be sought in
    "not_seekable",
    # It is live, and can't be opened again later
    "not_pausable",
    # The call shows a broadcast, which others may be watching too
    "shared",
    # play() or stop() was called before this could start
    "stopped",
    # The bot isn't in the call anymore
    "left",
]
"""What went wrong with something that plays in a call."""


class SlyngError(Exception):
    """Something that failed. ``code`` says what."""

    def __init__(
        self,
        code: SlyngErrorCode,
        message: str,
        call: str | None = None,
        missing: str | None = None,
    ) -> None:
        super().__init__(message)
        self.code: SlyngErrorCode = code
        self.message = message
        self.call = call
        """The API call that failed, such as ``SendMessage``."""
        self.missing = missing
        """For ``forbidden``: the permission that would have allowed it, when it is about one."""


class GrantError(SlyngError):
    """Something that couldn't be done for a person, or a request they refused.

    After ``grant_revoked`` and ``grant_expired`` the grant is of no use anymore.
    """

    def __init__(
        self,
        grant_code: GrantErrorCode,
        message: str,
        code: SlyngErrorCode = "forbidden",
        call: str | None = None,
        reason: str | None = None,
    ) -> None:
        super().__init__(code, message, call)
        self.grant_code: GrantErrorCode = grant_code
        self.reason = reason
        """More about what was wrong, for finding the mistake."""


class PlayerError(Exception):
    """Something that can't be played, paused or the like. ``code`` says why."""

    def __init__(self, code: PlayerErrorCode, message: str) -> None:
        super().__init__(message)
        self.code: PlayerErrorCode = code
        self.message = message


def from_failure(failure: Any, call: str | None = None) -> SlyngError:
    """What the core says went wrong, as an error."""
    if failure.grant_code:
        return GrantError(failure.grant_code, failure.message, failure.code, call, failure.reason)
    return SlyngError(failure.code, failure.message, call, failure.missing)
