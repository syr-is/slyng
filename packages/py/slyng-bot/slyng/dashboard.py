"""Checks who opened a bot's dashboard. Do this on your server, never in the page."""

from __future__ import annotations

import json
import time
from collections.abc import Mapping
from typing import Any, Literal, NotRequired, TypedDict, cast

from . import _core as core
from ._url import fetch_text, origin_of

LaunchProblem = Literal[
    "invalid",
    "wrong_site",
    "wrong_audience",
    "wrong_bot",
    "wrong_nonce",
    "expired",
    "unknown_key",
    "bad_signature",
]


class LaunchError(Exception):
    def __init__(self, code: LaunchProblem, message: str) -> None:
        super().__init__(message)
        self.code: LaunchProblem = code


class Profile(TypedDict):
    did: str
    username: NotRequired[str]
    display_name: NotRequired[str]
    avatar: NotRequired[str]


class DashboardLaunch(TypedDict):
    """Who opened a dashboard, as far as the site may say."""

    type: str
    site: str
    site_key: str
    audience: str
    bot: str
    private_id: str
    """The same each time this person opens something of this bot on this site."""
    surface: Literal["channel", "call", "dm"]
    server_id: NotRequired[str]
    """Where it was opened. Not in direct messages, as that would say who opened it."""
    channel_id: NotRequired[str]
    nonce: str
    issued_at: str
    expires_at: str
    profile: NotRequired[Profile]
    """Only if the person agreed to share it."""
    friends: NotRequired[list[str]]
    """The IDs of their friends, only if they agreed to share those too.

    These are only friends in the same server who share their own profile with this bot, 200 at
    most. It can be empty.
    """
    signature: str


async def verify_dashboard_launch(
    statement: Mapping[str, Any], *, site: str, audience: str, bot: str, nonce: str
) -> DashboardLaunch:
    """Checks what your page got from the app, and gives it back if all of it is right.

    Raises a ``LaunchError`` otherwise.

    :param site: The site your bot is on, such as ``https://chat.example``. Never take it from
        the statement.
    :param audience: Your dashboard's own origin.
    :param bot: Your bot's ID, as in ``client.user.id``.
    :param nonce: The one you made for this browser. Forget it afterwards, so it works only once.
    """
    text = json.dumps(statement)
    site, audience = origin_of(site), origin_of(audience)
    try:
        key = core.read_launch(text, site, audience, bot, nonce)
        core.verify_launch(text, key in await _site_keys(site, key))
    except core.Refused as refused:
        failure = refused.failure
    else:
        return cast(DashboardLaunch, json.loads(text))
    raise LaunchError(failure.code, failure.message)


_known: dict[str, tuple[float, set[str]]] = {}


async def _site_keys(site: str, wanted: str) -> set[str]:
    kept = _known.get(site)
    if kept:
        at, keys = kept
        if not core.keys_are_stale((time.monotonic() - at) * 1000, wanted in keys):
            return keys
    keys = set(core.launch_keys(await fetch_text(f"{site}/.well-known/did.json")))
    _known[site] = time.monotonic(), keys
    return keys
