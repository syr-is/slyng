"""What can go wrong."""

from __future__ import annotations

from typing import Any, Literal

from ._tables import GrantErrorCode

__all__ = ["GrantError", "GrantErrorCode", "SlyngError", "SlyngErrorCode"]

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
]
"""What went wrong, for telling errors apart in code."""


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


def from_failure(failure: Any, call: str | None = None) -> SlyngError:
    """What the core says went wrong, as an error."""
    if failure.grant_code:
        return GrantError(failure.grant_code, failure.message, failure.code, call, failure.reason)
    return SlyngError(failure.code, failure.message, call, failure.missing)
