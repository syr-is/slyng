"""Checks who signed in to your website with Slyng."""

from __future__ import annotations

import json
import time
from typing import Literal, NotRequired, TypedDict, cast

from . import _core as core
from ._url import fetch_text, origin_of, parse

SignInProblem = Literal[
    "invalid",
    "wrong_site",
    "wrong_client",
    "wrong_nonce",
    "expired",
    "unknown_key",
    "bad_signature",
]


class SignInError(Exception):
    def __init__(self, code: SignInProblem, message: str) -> None:
        super().__init__(message)
        self.code: SignInProblem = code


class TokenRole(TypedDict):
    id: str
    name: str


class TokenServer(TypedDict):
    id: str
    name: str
    display_name: str
    roles: list[TokenRole]


class IdToken(TypedDict):
    """Who signed in to your website, as far as they agreed to share it."""

    iss: str
    """The site. Together with ``sub`` it names an account on your website."""
    sub: str
    """The same each time this person signs in to this website, and only there."""
    aud: str
    iat: int
    exp: int
    auth_time: NotRequired[int]
    """When they signed in to Slyng."""
    nonce: str
    slyng_server: NotRequired[TokenServer]
    """With the scope ``slyng.server``: the server they picked."""
    slyng_did: NotRequired[str]
    """With the scope ``slyng.site``: their DID."""


class LogoutToken(TypedDict):
    """Someone removed your website in their settings. End the sessions of ``sub``."""

    iss: str
    sub: str
    aud: str | list[str]
    iat: int
    exp: int
    jti: str
    """Remember it for a few minutes if a second use would matter to you."""


async def verify_id_token(token: str, *, site: str, client_id: str, nonce: str) -> IdToken:
    """Checks the ``id_token`` that ``/oauth/token`` gave your server, and gives back what it says.

    Raises a ``SignInError`` if anything is wrong. Libraries for OpenID Connect do the same.

    :param site: The site you sent the person to, such as ``https://chat.example``. Never take it
        from the token.
    :param client_id: Your client ID, exactly as you sent it.
    :param nonce: The one you made for this browser. Forget it afterwards, so it works only once.
    """
    expected = core.ExpectedToken("id", origin_of(site), client_id, nonce)
    return cast(IdToken, await _verified(token, expected))


async def verify_logout_token(token: str, *, site: str, client_id: str) -> LogoutToken:
    """Checks the ``logout_token`` that the site sends to your logout address."""
    expected = core.ExpectedToken("logout", origin_of(site), client_id, "")
    return cast(LogoutToken, await _verified(token, expected))


async def _verified(token: str, expected: core.ExpectedToken) -> object:
    try:
        kid = core.read_token(token, expected)
        keys = await _site_keys(expected.site, kid)
        claims: object = core.verify_token(token, expected, keys.get(kid))
        return claims
    except core.Refused as refused:
        failure = refused.failure
    raise SignInError(failure.code, failure.message)


_known: dict[str, tuple[float, dict[str, str]]] = {}


async def _site_keys(site: str, wanted: str) -> dict[str, str]:
    kept = _known.get(site)
    if kept:
        at, keys = kept
        if not core.keys_are_stale((time.monotonic() - at) * 1000, wanted in keys):
            return keys
    config = json.loads(await fetch_text(f"{site}/.well-known/openid-configuration"))
    address = str(config.get("jwks_uri"))
    if config.get("issuer") != site or parse(address) is None or origin_of(address) != site:
        raise RuntimeError(f"{site} describes another site")
    keys = core.token_keys(await fetch_text(address))
    _known[site] = time.monotonic(), keys
    return keys
