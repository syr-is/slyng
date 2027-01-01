"""Asking people to let the bot act for them."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Literal

from . import _core as core
from ._messages import Ref, id_of
from ._proto import bot_pb2 as pb
from ._read import maybe
from ._rpc import Rpc
from ._tables import ASK_FOR_ANSWER_MS, Ability
from .content import Button
from .errors import SlyngError

GrantIdentity = Literal["private", "server", "site"]


@dataclass(frozen=True, slots=True)
class AbilityRequest:
    """What the bot wants to be allowed, and why, in words for the person."""

    id: Ability
    why: str
    required: bool = False
    """Without it the bot is of no use. Everything else can be refused on its own."""


@dataclass(frozen=True, slots=True)
class BotGrant:
    """What lets the bot act for someone.

    Keep it as JSON with ``json.dumps(dataclasses.asdict(grant))``, and get it back with
    ``BotGrant(**json.loads(text))``. Whoever has it and the bot's token can use it: keep both
    equally safe.
    """

    id: str
    did: str
    """Who allowed it."""
    site: str
    """The site it is for, and the only one."""
    key: str = field(repr=False)
    """The private key for this grant alone. It was made here and never left."""
    abilities: list[str]
    servers: list[str] | None
    """The only servers it covers, or None for all where both are."""
    expires_at: str | None


@dataclass(frozen=True, slots=True)
class KnownPerson:
    """Who someone is, as they let the site say it."""

    identity: GrantIdentity
    id: str
    """Their DID with ``site``, and their private ID otherwise."""
    server: dict[str, Any] | None
    statement: dict[str, Any]
    """The same, signed by the site."""


@dataclass(frozen=True, slots=True)
class GrantAnswer:
    """One of the two: a grant if the bot asked for abilities, and who they are otherwise."""

    grant: BotGrant | None = None
    person: KnownPerson | None = None


def new_bot_key() -> str:
    """Makes a key for a bot. Keep it where you keep the token, and never send it to anyone."""
    return core.new_key()


def identity_of(grant: BotGrant) -> core.Identity:
    """Who signs for someone with this grant."""
    core.public_key(grant.key)
    return core.Identity(grant.did, grant.id, grant.site, grant.key)


async def own_identity(rpc: Rpc, key: str, bot: str) -> core.Identity:
    """The key the bot has as itself. Registers it if the site knows none yet."""
    core.public_key(key)
    known = await rpc.get_key()
    if not known.key:
        start = await rpc.start_key()
        proof = core.key_proof(bot, start.site, start.challenge, key)
        known = await rpc.register_key(pb.RegisterKeyRequest(proof=proof))
    core.check_own_key(key, known.key, bool(known.grant_id))
    return core.Identity(bot, known.grant_id, known.site, key)


class GrantRequest:
    """A question to someone, good for 10 minutes and for one answer."""

    def __init__(
        self, id: str, url: str, expires_at: float, wait: Callable[[], Awaitable[GrantAnswer]]
    ) -> None:
        self.id = id
        self.url = url
        """Where the person answers. Only they can open it."""
        self.expires_at = datetime.fromtimestamp(expires_at / 1000, timezone.utc)
        self._wait = wait
        self._answer: asyncio.Future[GrantAnswer] | None = None

    def button(self, label: str = "Choose what to allow") -> Button:
        """A button that opens it, for a message to that person."""
        return Button(label, url=self.url)

    async def answer(self) -> GrantAnswer:
        """What they allowed, which can be less than what was asked for.

        Raises a ``GrantError`` with ``request_refused`` if they refuse, and a ``SlyngError``
        with ``timeout`` if they don't answer.
        """
        if self._answer is None:
            self._answer = asyncio.ensure_future(self._wait())
        return await asyncio.shield(self._answer)


async def ask_for(
    rpc: Rpc,
    own: core.Identity,
    person: Ref,
    *,
    identity: GrantIdentity | None,
    abilities: Sequence[AbilityRequest],
    servers: Sequence[Ref] | None,
    days: int | None,
    return_to: str | None,
    state: str | None,
    # The next news about a request, or None after so many seconds.
    news: Callable[[str, float], Awaitable[pb.GrantUpdate | None]],
) -> GrantRequest:
    said: dict[str, Any] = {
        "person": id_of(person),
        "identity": identity,
        "abilities": [
            {"id": one.id, "why": one.why, "required": one.required} for one in abilities
        ],
        "servers": None if servers is None else [id_of(one) for one in servers],
        "days": days,
        "returnTo": return_to,
        "state": state,
    }
    options = {name: value for name, value in said.items() if value is not None}
    request, key, expires_at = core.ask(own, options)
    ref = await rpc.request_grant(pb.GrantRequest(request=request))

    async def wait() -> GrantAnswer:
        while True:
            left = expires_at - core.now()
            told = await news(ref.id, min(left, ASK_FOR_ANSWER_MS) / 1000) if left > 0 else None
            update = told or await _ask_again(rpc, ref.id)
            if update:
                return _answer_of(update, key)
            if left <= 0:
                raise SlyngError("timeout", "Nobody answered the request in time")

    return GrantRequest(ref.id, ref.url, expires_at, wait)


async def _ask_again(rpc: Rpc, id: str) -> pb.GrantUpdate | None:
    try:
        found = await rpc.get_grant_answer(pb.GrantRequestRef(id=id))
    except SlyngError as error:
        if error.code == "not_found":
            return None
        raise
    return found.answer if found.HasField("answer") else None


def _answer_of(update: pb.GrantUpdate, key: str) -> GrantAnswer:
    answer = core.read_answer(update.state, maybe(update, "grant"), maybe(update, "statement"), key)
    if not isinstance(answer, str):
        return GrantAnswer(
            grant=BotGrant(
                id=answer.id,
                did=answer.did,
                site=answer.site,
                key=answer.key,
                abilities=answer.abilities,
                servers=answer.servers,
                expires_at=getattr(answer, "expires-at"),
            )
        )
    said = json.loads(answer)
    person = KnownPerson(said["identity"], said["person"], said.get("server"), said)
    return GrantAnswer(person=person)
