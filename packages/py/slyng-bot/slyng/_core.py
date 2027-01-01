"""The part that all bot libraries share: packages/rust/slyng-bot-core, as WebAssembly.

It decides, signs and checks. Sending, waiting, the time and randomness stay here.
"""

from __future__ import annotations

import json
import secrets
import threading
import time
from collections.abc import Mapping
from dataclasses import dataclass
from importlib.resources import files
from typing import Any, Final, Literal, cast

from wasmtime import Engine, Store
from wasmtime.component import Component, Func, Linker, Record, ResourceAny, Variant

from .errors import SlyngError, from_failure

_VERSION: Final = "0.1.0"
_NAMES: Final = {
    "newBotKey()": "new_bot_key()",
    "allowInsecure": "allow_insecure",
    "customId": "custom_id",
}
"""What the core calls things that have another name here."""


@dataclass(frozen=True, slots=True)
class Failure:
    """What went wrong, as the core tells it."""

    code: Any
    message: str
    grant_code: Any = None
    reason: str | None = None
    missing: str | None = None


class Refused(Exception):
    """The core gave a reason instead of an answer."""

    def __init__(self, failure: Failure) -> None:
        super().__init__(failure.message)
        self.failure = failure


def _words(text: str) -> str:
    for theirs, ours in _NAMES.items():
        text = text.replace(theirs, ours)
    return text


def _failure(record: Record) -> Failure:
    said = {name.replace("-", "_"): value for name, value in vars(record).items()}
    said["message"] = _words(said["message"])
    return Failure(**said)


def _record(**values: object) -> Record:
    record = Record()
    for name, value in values.items():
        setattr(record, name.replace("_", "-"), value)
    return record


class Core:
    """One instance of the core. Only one thread at a time may use it."""

    def __init__(self, engine: Engine, component: Component) -> None:
        self.store = Store(engine)
        self._instance = Linker(engine).instantiate(self.store, component)
        self._functions: dict[tuple[str, str], Func] = {}

    def call(self, interface: str, name: str, *args: object) -> Any:
        """Calls a function, and gives what it gives, as wasmtime puts it."""
        function = self._functions.get((interface, name))
        if function is None:
            function = self._find(interface, name)
            self._functions[interface, name] = function
        answer = function(self.store, *args)
        function.post_return(self.store)
        return answer

    def ask(self, interface: str, name: str, *args: object) -> Any:
        """The same for a function that can refuse. Raises ``Refused`` then."""
        answer = self.call(interface, name, *args)
        # wasmtime only says which of the two it is where it couldn't be told apart.
        if isinstance(answer, Variant):
            if answer.tag == "ok":
                return answer.payload
            raise Refused(_failure(cast(Record, answer.payload)))
        if isinstance(answer, Record):
            raise Refused(_failure(answer))
        return answer

    def _find(self, interface: str, name: str) -> Func:
        inside = self._instance.get_export_index(
            self.store, f"slyng:bot-core/{interface}@{_VERSION}"
        )
        index = inside and self._instance.get_export_index(self.store, name, inside)
        function = index and self._instance.get_func(self.store, index)
        if not function:
            raise RuntimeError(f"The core has no {interface}.{name}")
        return function


_lock = threading.Lock()
_compiled: tuple[Engine, Component] | None = None
_here = threading.local()


def core() -> Core:
    """Loaded when it is first needed, and once more for every thread that uses it."""
    global _compiled
    known: Core | None = getattr(_here, "core", None)
    if known is not None:
        return known
    with _lock:
        if _compiled is None:
            wasm = files(__package__).joinpath("_wasm/slyng_bot_core.wasm").read_bytes()
            engine = Engine()
            _compiled = engine, Component(engine, wasm)
    _here.core = Core(*_compiled)
    return core()


def now() -> float:
    """Milliseconds since 1970, as the core counts."""
    return time.time() * 1000


def _trying(interface: str, name: str, *args: object) -> Any:
    """Raises what the core refuses as a ``SlyngError``."""
    try:
        return core().ask(interface, name, *args)
    except Refused as refused:
        failure = refused.failure
    raise from_failure(failure)


# ── Calls ──────────────────────────────────────────────────────────────────


@dataclass(frozen=True, slots=True)
class Refusal:
    """An answer that isn't one: the gRPC status, and what came with it."""

    status: int
    details: str
    metadata: Mapping[str, str]

    def _wire(self) -> Record:
        return _record(
            status=self.status,
            details=self.details,
            retry_after_ms=self.metadata.get("retry-after-ms"),
            slyng_error=self.metadata.get("slyng-error"),
            slyng_error_reason=self.metadata.get("slyng-error-reason"),
            missing_permission=self.metadata.get("missing-permission"),
            error_code=self.metadata.get("error-code"),
        )


def after_failure(
    call: str, refusal: Refusal, token: str, attempt: int, may_drop_signature: bool
) -> float | Literal["unsigned"] | Failure:
    """How long to wait before the same again, or why to give up."""
    args = call, refusal._wire(), token, attempt, may_drop_signature
    then = core().call("calls", "after-failure", *args)
    if then is None:
        return "unsigned"
    return _failure(then) if isinstance(then, Record) else float(then)


def check_address(scheme: str, host: str, port: str, allow_insecure: bool) -> tuple[str, bool]:
    """Where to connect to, and whether the way there is encrypted."""
    found = core().call("calls", "check-address", scheme, host, port, allow_insecure)
    if found.tag == "err":
        raise from_failure(_failure(found.payload))
    return found.payload.address, found.payload.secure


def check_token(token: str) -> str:
    # Halves of characters can't be handed on, and the error for that would hold the token.
    if any("\ud800" <= char <= "\udfff" for char in token):
        raise SlyngError("bad_token", "The token has characters that no token has")
    return str(_trying("calls", "check-token", token))


def check_built(what: str, data: Mapping[str, object]) -> None:
    """Raises if something is missing that the server would refuse it for."""
    wrong = core().call("calls", "check-built", what, json.dumps(data))
    if wrong:
        raise ValueError(_words(wrong))


# ── The live connection ────────────────────────────────────────────────────

Ending = tuple[Literal["closed", "silent"], None] | tuple[Literal["told", "refused"], Record]
"""How a stream ended."""
CLOSED: Final[Ending] = ("closed", None)
SILENT: Final[Ending] = ("silent", None)


def told(reason: str, reconnect: bool) -> Ending:
    return "told", _record(reason=reason, reconnect=reconnect)


def turned_down(refusal: Refusal, token: str) -> Ending:
    return "refused", _record(refusal=refusal._wire(), token=token)


@dataclass(frozen=True, slots=True)
class Again:
    attempt: int
    delay: float


class Session:
    """Knows where the event stream left off, and when to try again."""

    def __init__(self, silence: float, backoff: float, max_backoff: float) -> None:
        # It lives in this instance, whoever calls it later.
        self._core = core()
        timing = _record(
            silence=float(silence), backoff=float(backoff), max_backoff=float(max_backoff)
        )
        self._self: ResourceAny = self._core.call("live", "[constructor]session", timing)

    def _call(self, name: str, *args: object) -> Any:
        return self._core.call("live", f"[method]session.{name}", self._self, *args)

    def hello(self, now: float) -> tuple[str, int] | None:
        """A new stream is open. What to go on with, if there was one before."""
        resume = self._call("hello", now)
        return resume and (getattr(resume, "session-id"), int(getattr(resume, "last-sequence")))

    def beat(self, now: float) -> bool:
        """Time for a heartbeat. False when the line must be dead."""
        return bool(self._call("beat", now))

    def ready(self, id: str, sequence: int, now: float) -> bool:
        """True if the bot was connected before, so that it missed something."""
        return bool(self._call("ready", id, float(sequence), now))

    def resumed(self, now: float) -> None:
        self._call("resumed", now)

    def received(self, sequence: int, now: float) -> bool:
        """Whether it is new."""
        return bool(self._call("received", float(sequence), now))

    def ended(self, ending: Ending, random: float) -> Again | Failure:
        then = self._call("ended", Variant(*ending), random)
        if then.tag == "again":
            return Again(then.payload.attempt, then.payload.delay)
        return _failure(then.payload)


# ── Signing ────────────────────────────────────────────────────────────────


@dataclass(frozen=True, slots=True)
class Identity:
    """Whose key signs, and what allows it."""

    did: str
    grant: str
    site: str
    key: str

    def __repr__(self) -> str:
        return f"Identity({self.did!r}, {self.grant!r}, {self.site!r})"

    def _wire(self) -> Record:
        return _record(did=self.did, grant=self.grant, site=self.site, key=self.key)


@dataclass(frozen=True, slots=True)
class Place:
    """What a request doesn't say by itself."""

    server_id: str | None = None
    action: str | None = None
    """For what two abilities can do. The first that fits otherwise."""
    edits: str | None = None
    """The action behind a message, before it is changed."""


def new_key() -> str:
    return str(core().call("signing", "new-key", secrets.token_bytes(32)))


def public_key(key: str) -> str:
    """Raises if it isn't a key."""
    return str(_trying("signing", "public-key", key))


def sign_call(call: str, request: bytes, who: Identity, place: Place) -> bytes:
    """Signs a request exactly as it is sent, since that is what the site compares."""
    at = _record(server_id=place.server_id, action=place.action, edits=place.edits)
    args = call, request, who._wire(), at, now(), secrets.token_bytes(36)
    return str(_trying("signing", "sign-call", *args)).encode()


def key_proof(bot: str, site: str, challenge: str, key: str) -> str:
    return str(_trying("signing", "key-proof", bot, site, challenge, key))


def check_own_key(key: str, known: str | None, has_grant: bool) -> None:
    _trying("signing", "check-own-key", key, known, has_grant)


def ask(bot: Identity, options: Mapping[str, object]) -> tuple[str, str, float]:
    """The signed question, the key of the grant that comes of it, and until when it is good."""
    args = bot._wire(), json.dumps(options), now(), secrets.token_bytes(50)
    found = _trying("signing", "ask", *args)
    return found.request, found.key, getattr(found, "expires-at")


def read_answer(state: str, grant: str | None, statement: str | None, key: str) -> Any:
    """A record of the grant, or who the person is as JSON."""
    return _trying("signing", "read-answer", state, grant, statement, key)


# ── Statements ─────────────────────────────────────────────────────────────


def keys_are_stale(age: float | None, has_key: bool) -> bool:
    """Whether to fetch a site's keys again. Without an age they never were."""
    return bool(core().call("statements", "keys-are-stale", age, has_key))


def read_launch(statement: str, site: str, audience: str, bot: str, nonce: str) -> str:
    """Gives the key that signed it, which has to be one of ``launch_keys``."""
    expected = _record(site=site, audience=audience, bot=bot, nonce=nonce)
    return str(core().ask("statements", "read-launch", statement, expected, now()))


def verify_launch(statement: str, known: bool) -> None:
    core().ask("statements", "verify-launch", statement, known)


def launch_keys(did_document: str) -> list[str]:
    return list(core().call("statements", "launch-keys", did_document))


@dataclass(frozen=True, slots=True)
class ExpectedToken:
    kind: Literal["id", "logout"]
    site: str
    client_id: str
    nonce: str

    def _wire(self) -> Record:
        return _record(site=self.site, client_id=self.client_id, nonce=self.nonce)


def read_token(token: str, expected: ExpectedToken) -> str:
    """Gives the ``kid``, which has to be one of ``token_keys``."""
    args = token, expected.kind, expected._wire(), now()
    return str(core().ask("statements", "read-token", *args))


def verify_token(token: str, expected: ExpectedToken, x: str | None) -> Any:
    """Gives the claims."""
    return json.loads(
        core().ask("statements", "verify-token", token, expected.kind, expected._wire(), x)
    )


def token_keys(jwks: str) -> dict[str, str]:
    return {key.kid: key.x for key in core().call("statements", "token-keys", jwks)}
