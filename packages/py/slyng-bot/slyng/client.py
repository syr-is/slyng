"""The connection to a Slyng site, and everything the bot knows of it."""

from __future__ import annotations

import asyncio
import inspect
import logging
import time
from collections.abc import Awaitable, Callable, Coroutine, Iterable, Sequence
from dataclasses import asdict
from datetime import datetime, timezone
from types import TracebackType
from typing import TYPE_CHECKING, Any, Literal, Self, TypeVar, Unpack, cast

from google.protobuf.message import Message as Wire

from . import _core as core
from ._connection import Connection, Timing
from ._events import EVENTS, TypedEvents
from ._messages import MessageOptions, Ref, id_of
from ._methods import SIGNED_AS_BOT
from ._proto import bot_pb2 as pb
from ._read import maybe, read, when
from ._rpc import Rpc
from ._tables import ANSWERS_KEPT, AUTHOR_WAIT_MS, JUST_JOINED_MS, LOOK_AGAIN_MS
from .acting import Acting
from .data import OwnVoiceState, Presence, PresenceOptions, Reaction, Status
from .errors import SlyngError
from .events import (
    BotEnvironment,
    DeletedCategory,
    DeletedMessage,
    GrantNews,
    PinChange,
    PollChange,
    ReactionChange,
    Reconnecting,
    Resumed,
    Typing,
    UserIdChange,
)
from .grants import (
    AbilityRequest,
    BotGrant,
    GrantIdentity,
    GrantRequest,
    ask_for,
    own_identity,
)
from .interactions import interaction_from
from .models import (
    Commands,
    Member,
    Message,
    Role,
    Server,
    TextChannel,
    ThreadChannel,
    User,
    VoiceChannel,
    VoiceState,
    poll_results,
)

if TYPE_CHECKING:
    from .voice import Broadcast, Call

log = logging.getLogger("slyng")

C = TypeVar("C", bound=TextChannel)


class Users:
    def __init__(self, client: Client) -> None:
        self._client = client
        self.cache: dict[str, User] = {}
        """Everyone the bot came across."""
        self._fetching: dict[str, asyncio.Task[User]] = {}

    async def fetch(self, user: Ref, *, force: bool = False) -> User:
        """From the cache if they are in it, unless you ``force`` it."""
        id = id_of(user)
        known = self.cache.get(id)
        if known and not known.partial and not force:
            return known
        fetching = self._fetching.get(id)
        if not fetching:
            fetching = self._fetching[id] = asyncio.ensure_future(self._fetch(id))
            fetching.add_done_callback(lambda _: self._fetching.pop(id, None))
        # Somebody else may be waiting for the same.
        return await asyncio.shield(fetching)

    async def _fetch(self, id: str) -> User:
        data = await self._client._rpc.get_user(pb.UserRef(user_id=id))
        return self._client._user(id)._patch(data)

    async def send(
        self, user: Ref, content: str | None = None, /, **options: Unpack[MessageOptions]
    ) -> Message:
        """The same as ``user.send()``."""
        return await self._client._user(id_of(user)).send(content, **options)


class Servers:
    def __init__(self) -> None:
        self.cache: dict[str, Server] = {}


class Channels:
    def __init__(self, client: Client) -> None:
        self._client = client
        self.cache: dict[str, TextChannel] = {}
        """Every channel the bot can read, direct messages included."""

    async def fetch_direct(self) -> list[TextChannel]:
        found = await self._client._rpc.list_direct_messages()
        return [self._client._channel(one) for one in found.items]


class Client(TypedEvents):
    """A bot on a Slyng site.

    ::

        client = Client("https://app.slyng.gg")

        @client.on("message_create")
        async def answer(message: Message) -> None:
            if message.content == "!ping":
                await message.reply("Pong!")

        client.run(token)

    :param url: The address of the Slyng site, such as ``https://app.slyng.gg``.
    :param key: The bot's own key, from ``new_bot_key()`` or the page for developers. With it the
        bot can ask people to act for them, and signs what it does. Keep it where the token is.
    :param expect: ``"production"`` or ``"sandbox"``. With a token of the other kind, logging in
        fails with ``wrong_environment``, before the bot has seen anything.
    :param allow_insecure: Allow plain http:// to another computer. Anyone in between can then
        read the token.
    """

    def __init__(
        self,
        url: str,
        *,
        key: str | None = None,
        presence: PresenceOptions | None = None,
        expect: Literal["production", "sandbox"] | None = None,
        allow_insecure: bool = False,
    ) -> None:
        self.url = url
        self.servers = Servers()
        self.channels = Channels(self)
        self.users = Users(self)
        self.commands = Commands(self)
        """Commands that work in every server and in direct messages."""
        self.presences: dict[str, Presence] = {}
        self.voice_states: dict[str, VoiceState] = {}
        """Who is in a call, by DID. A bot can be in several, and here it is the one it joined last.
        ``voice_states_of()`` has all of them.
        """
        self.calls: dict[str, Call] = {}
        """The calls the bot is in, by channel."""
        self._own_voice: dict[str, OwnVoiceState] = {}
        """What the bot said about the calls it is in, the latest one last."""
        self._unsaid: dict[str, None] = {}
        """Calls that changed while there was no connection to say so."""
        self._joining: dict[str, asyncio.Lock] = {}
        self._in_calls: dict[str, dict[str | None, VoiceState]] = {}
        """Who is in a call, by DID."""
        self.user: User | None = None
        """The bot. None until it is ready."""
        self.environment: BotEnvironment | None = None
        """Whether it is the live one. None until it is ready."""

        self._key = key
        self._presence = presence
        self._expect = expect
        self._refused: SlyngError | None = None
        self._allow_insecure = allow_insecure
        self._listeners: dict[str, list[Callable[..., object]]] = {}
        self._tasks: set[asyncio.Future[Any]] = set()
        self._at_close: list[Callable[[], object]] = []
        self._is_ready = False
        self._open_rpc: Rpc | None = None
        self._connection: Connection | None = None
        self._running: asyncio.Task[None] | None = None
        self._own: asyncio.Task[core.Identity] | None = None
        self._own_id: str | None = None
        # What came of requests, until somebody asks.
        self._answers: dict[str, pb.GrantUpdate] = {}
        self._awaited: dict[str, asyncio.Future[pb.GrantUpdate | None]] = {}
        self._queues: dict[str, asyncio.Task[None]] = {}
        self._looked_up: dict[str, float] = {}

    # ── Listening ──────────────────────────────────────────────────────────

    def _on(self, event: str, listener: Callable[..., object] | None) -> object:
        if listener is None:
            return lambda listener: self._on(event, listener)
        self._listen(event, listener)
        return listener

    def off(self, event: str, listener: Callable[..., object]) -> None:
        """Stops calling a function."""
        listeners = self._listeners.get(event, [])
        if listener in listeners:
            listeners.remove(listener)

    async def _wait_for(
        self, event: str, check: Callable[..., bool] | None, timeout: float | None
    ) -> object:
        found: asyncio.Future[Any] = asyncio.get_running_loop().create_future()

        def listener(*args: Any) -> None:
            if not found.done() and (check is None or check(*args)):
                found.set_result(args[0] if len(args) == 1 else args)

        def closed() -> None:
            if not found.done():
                found.set_exception(_closed())

        undo = [self._listen(event, listener), self._on_close(closed)]
        try:
            return await asyncio.wait_for(found, timeout)
        finally:
            for one in undo:
                one()

    def _listen(self, event: str, listener: Callable[..., object]) -> Callable[[], None]:
        if event not in EVENTS:
            raise ValueError(f"There is no event called {event!r}")
        self._listeners.setdefault(event, []).append(listener)
        return lambda: self.off(event, listener)

    def _emit(self, event: str, *args: object) -> None:
        for listener in tuple(self._listeners.get(event, ())):
            try:
                result = listener(*args)
            except Exception as error:
                self._failed(event, error)
            else:
                if inspect.isawaitable(result):
                    self._spawn(event, result)

    def _spawn(self, event: str, work: Awaitable[Any]) -> None:
        """Runs it in the background. ``event`` is what it is about."""

        def done(task: asyncio.Future[Any]) -> None:
            self._tasks.discard(task)
            error = None if task.cancelled() else task.exception()
            if error:
                self._failed(event, error)

        task = asyncio.ensure_future(work)
        self._tasks.add(task)
        task.add_done_callback(done)

    def _failed(self, event: str, error: BaseException) -> None:
        if event != "error" and self._listeners.get("error"):
            self._emit("error", error)
        else:
            log.error("A listener of %s failed", event, exc_info=error)

    # ── Connecting ─────────────────────────────────────────────────────────

    def is_ready(self) -> bool:
        """Connected, and the caches are filled."""
        return self._is_ready and self._connection is not None and self._connection.open

    def run(self, token: str) -> None:
        """Connects, and stays until the program is stopped or the connection is gone for good."""
        try:
            asyncio.run(self.start(token))
        except KeyboardInterrupt:
            pass

    async def start(self, token: str) -> None:
        """The same as ``run()`` for a program that has a loop already.

        Raises when the connection is gone for good.
        """
        try:
            await self.login(token)
            await self.wait_closed()
        finally:
            await self.close()

    async def login(self, token: str) -> None:
        """Connects, and stays connected in the background until ``close()``.

        Raises when the token isn't accepted or the server can't be reached.
        """
        if self._open_rpc:
            raise SlyngError("invalid", "This client is already logged in")
        secret = core.check_token(token if isinstance(token, str) else "")
        # Tokens from before 1.4.1 don't say. The server does, once the bot is connected.
        if secret.startswith("slyng_live_"):
            self._check("production")
        elif secret.startswith("slyng_sandbox_"):
            self._check("sandbox")
        self._refused = None
        rpc = self._open_rpc = Rpc(self.url, secret, self._allow_insecure)
        rpc.sign_own = self._signed
        self._connection = Connection(rpc, self)
        self._ready_now = asyncio.Event()
        running = self._running = asyncio.create_task(self._connection.run())
        running.add_done_callback(self._ended)
        ready = asyncio.create_task(self._ready_now.wait())
        try:
            await asyncio.wait({running, ready}, return_when=asyncio.FIRST_COMPLETED)
        except asyncio.CancelledError:
            await self.close()
            raise
        finally:
            ready.cancel()
        # A listener of `ready` may have closed it already.
        if not self._ready_now.is_set():
            error = None if running.cancelled() else running.exception()
            await self.close()
            raise self._refused or error or _closed()

    def _check(self, kind: Literal["production", "sandbox"]) -> None:
        if not self._expect or self._expect == kind:
            return
        names = {"production": "the live bot", "sandbox": "a sandbox"}
        raise SlyngError(
            "wrong_environment",
            f"This is the token of {names[kind]}, and the program expects {names[self._expect]}",
        )

    async def wait_closed(self) -> None:
        """Until the client is closed. Raises when the connection is gone for good."""
        if self._running:
            await asyncio.wait({self._running})
            if not self._running.cancelled() and (error := self._running.exception()):
                raise error

    def _ended(self, running: asyncio.Task[None]) -> None:
        error = None if running.cancelled() else running.exception()
        if error and self._is_ready:
            self._is_ready = False
            if self._listeners.get("error"):
                self._emit("error", error)
            self._spawn("error", self.close())

    async def close(self) -> None:
        """Disconnects. Listeners that are still at it are left to finish."""
        rpc, connection, running = self._open_rpc, self._connection, self._running
        if not rpc or not connection:
            return
        self._open_rpc = self._connection = None
        self._is_ready = False
        self.environment = None
        if self._own:
            self._own.cancel()
        self._own = self._own_id = None
        for awaited in self._awaited.values():
            if not awaited.done():
                awaited.set_exception(_closed())
        self._own_voice.clear()
        self._unsaid.clear()
        for run in tuple(self._at_close):
            run()
        calls = [call.leave("the bot disconnected") for call in self.calls.values()]
        connection.close()
        await asyncio.gather(*calls, return_exceptions=True)
        if running:
            await asyncio.wait({running})
        await rpc.close()

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(
        self,
        kind: type[BaseException] | None,
        error: BaseException | None,
        trace: TracebackType | None,
    ) -> None:
        await self.close()

    def _on_close(self, run: Callable[[], object]) -> Callable[[], None]:
        self._at_close.append(run)

        def undo() -> None:
            if run in self._at_close:
                self._at_close.remove(run)

        return undo

    @property
    def _rpc(self) -> Rpc:
        if not self._open_rpc:
            raise SlyngError("not_ready", "Call client.login() first")
        return self._open_rpc

    def _send(self, frame: pb.ClientFrame) -> bool:
        """Whether there was a connection to send it over."""
        return self._connection is not None and self._connection.send(frame)

    def set_presence(
        self,
        status: Status = "online",
        *,
        custom_status: str | None = None,
        custom_emoji: str | None = None,
    ) -> None:
        self._presence = PresenceOptions(status, custom_status, custom_emoji)
        self._send_presence()

    def _send_presence(self) -> None:
        now = self._presence
        if now:
            presence = pb.SetPresence(
                status=now.status, custom_status=now.custom_status, custom_emoji=now.custom_emoji
            )
            self._send(pb.ClientFrame(presence=presence))

    # ── Acting for people ──────────────────────────────────────────────────

    def as_(self, grant: BotGrant) -> Acting:
        """Does things for someone who allowed it. Each of them is signed with that grant."""
        return Acting(self, grant)

    async def request_grant(
        self,
        person: Ref,
        *,
        abilities: Sequence[AbilityRequest] = (),
        identity: GrantIdentity | None = None,
        servers: Sequence[Ref] | None = None,
        days: int | None = None,
        return_to: str | None = None,
        state: str | None = None,
    ) -> GrantRequest:
        """Asks someone to let the bot know them or act for them.

        Send them the link or the button, and wait for the ``answer()``. Needs the option ``key``.

        :param person: Who to ask: a DID or user, or the private ID that a dashboard gets.
        :param identity: How the bot may know them. ``site`` is their DID, and the only one that
            goes with abilities. The default is ``site`` with abilities, and ``private`` without.
        :param servers: Only in these. Otherwise the person chooses among all that they share
            with the bot.
        :param days: What the bot suggests, up to 90. The person decides.
        :param return_to: Where the browser goes afterwards, on the website its creator set for
            the bot.
        :param state: Comes back with ``return_to`` as it is.
        """
        # If it didn't work before, the creator may have set it right since.
        if not self._own_id:
            self._own = None
        return await ask_for(
            self._rpc,
            await self._identity(),
            person,
            identity=identity,
            abilities=abilities,
            servers=servers,
            days=days,
            return_to=return_to,
            state=state,
            news=self._news_of,
        )

    async def _identity(self) -> core.Identity:
        """The bot itself, as it signs. Asked for once per connection."""
        if not self._key:
            raise SlyngError("no_key", "Give the client a key first. new_bot_key() makes one")
        if not self.user:
            raise SlyngError("not_ready", "The bot is not ready yet")
        if not self._own:
            self._own = asyncio.create_task(self._find_identity(self._key, self.user.id))
            self._own.add_done_callback(self._forget_failed)
        try:
            return await asyncio.shield(self._own)
        except asyncio.CancelledError:
            task = asyncio.current_task()
            if task and task.cancelling():
                raise
        raise _closed()

    def _forget_failed(self, asked: asyncio.Task[core.Identity]) -> None:
        """It may have been the server that was restarting, so not for good."""
        if asked.cancelled() or not asked.exception():
            return

        def forget() -> None:
            if self._own is asked:
                self._own = None

        asyncio.get_running_loop().call_later(Timing.key_again_ms / 1000, forget)

    async def _find_identity(self, key: str, id: str) -> core.Identity:
        own = await own_identity(self._rpc, key, id)
        self._own_id = own.grant
        return own

    async def _signed(self, call: str, request: Wire, body: bytes) -> bytes | None:
        """What the bot changes as itself is signed too, where it knows enough to do so."""
        if not self._key or not self.user or call not in SIGNED_AS_BOT:
            return None
        asked: Any = request
        channel_id = getattr(asked, "channel_id", "") or getattr(asked, "thread_id", "")
        place = core.Place(getattr(asked, "server_id", "") or None)
        if channel_id:
            channel = self.channels.cache.get(channel_id)
            if not channel or channel.partial:
                return None
            place = core.Place(channel.server_id)
            if call in ("EditMessage", "DeleteMessage"):
                message = channel.messages.cache.get(asked.message_id)
                if not message:
                    return None
                others = message.author_id != self.user.id
                action = "messages.moderate" if others else None
                place = core.Place(channel.server_id, action, message.action_id)
        elif not place.server_id and call != "OpenDirectMessage":
            return None
        try:
            own = await self._identity()
        except SlyngError:
            # It goes on without, as bots without a key do. `request_grant` says what is wrong.
            return None
        return core.sign_call(call, body, own, place)

    async def _news_of(self, id: str, within: float) -> pb.GrantUpdate | None:
        early = self._answers.pop(id, None)
        if early:
            return early
        if not self._open_rpc:
            raise _closed()
        awaited: asyncio.Future[pb.GrantUpdate | None]
        awaited = self._awaited[id] = asyncio.get_running_loop().create_future()
        try:
            return await asyncio.wait_for(awaited, within)
        except TimeoutError:
            return None
        finally:
            self._awaited.pop(id, None)

    def _grant_news(self, update: pb.GrantUpdate) -> None:
        if update.request:
            awaited = self._awaited.get(update.request)
            if awaited and not awaited.done():
                awaited.set_result(update)
                return
            self._answers[update.request] = update
            if len(self._answers) > ANSWERS_KEPT:
                del self._answers[next(iter(self._answers))]
        elif update.grant_id and update.state == "ending":
            news = GrantNews(update.grant_id, expires_at=when(update.expires_at))
            self._emit("grant_ending", news)
        elif update.grant_id and update.state == "ended":
            if update.grant_id == self._own_id:
                self._own = self._own_id = None
            self._emit("grant_ended", GrantNews(update.grant_id, maybe(update, "code")))

    # ── The caches ─────────────────────────────────────────────────────────

    def _user(self, id: str) -> User:
        user = self.users.cache.get(id)
        if not user:
            user = self.users.cache[id] = User(self, id)
        return user

    def _channel(self, data: pb.Channel) -> TextChannel:
        kinds: dict[str, type[TextChannel]] = {"voice": VoiceChannel, "thread": ThreadChannel}
        channel = self._channel_as(kinds.get(data.type, TextChannel), data.id)
        channel._patch(data)
        return channel

    def _thread(self, data: pb.Thread) -> ThreadChannel:
        return self._channel_as(ThreadChannel, data.id)._patch_thread(data)

    def _channel_by_id(self, id: str) -> TextChannel:
        return self.channels.cache.get(id) or self._channel_as(TextChannel, id)

    def _channel_as(self, kind: type[C], id: str) -> C:
        known = self.channels.cache.get(id)
        if type(known) is kind:
            return known
        channel = kind(self, id)
        if known:
            channel.messages.cache = known.messages.cache
        self.channels.cache[id] = channel
        return channel

    def _message(self, data: pb.Message) -> Message:
        messages = self._channel_by_id(data.channel_id).messages
        known = messages.cache.get(data.id)
        if known:
            return known._patch(data)
        message = Message(self, data)
        if not message.ephemeral:
            messages._add(message)
        return message

    def _server(self, data: pb.Server) -> Server:
        known = self.servers.cache.get(data.id)
        if known:
            return known._patch(data)
        server = self.servers.cache[data.id] = Server(self, data)
        return server

    # ── What happens ───────────────────────────────────────────────────────

    def _resumed(self, replayed: bool) -> None:
        self._say_voice()
        self._emit("resumed", Resumed(missed=not replayed))

    def _reconnecting(self, attempt: int, delay_ms: float) -> None:
        self._emit("reconnecting", Reconnecting(attempt, delay_ms / 1000))

    def _event(self, name: str, frame: pb.ServerFrame) -> None:
        try:
            if name != "ready":
                handle = _HANDLERS.get(name)
                if handle:
                    handle(self, frame)
                return
            told = frame.ready.environment
            kind: Literal["production", "sandbox"] = (
                "sandbox" if told.kind == "sandbox" else "production"
            )
            try:
                self._check(kind)
            except SlyngError as error:
                self._refused = error
                if self._connection:
                    self._connection.close()
                return
            self.environment = BotEnvironment(kind, told.sandbox_name or None)
            self._start(frame.ready)
            if not self._is_ready:
                self._is_ready = True
                self._ready_now.set()
                self._emit("ready", self)
        except Exception as error:
            # One odd event shouldn't end the connection.
            self._failed(name, error)

    def _start(self, data: pb.Ready) -> None:
        """Everything as it is now, on the first connection and after a long break."""
        if data.HasField("user"):
            self.user = self._user(data.user.id)._patch(data.user)

        _keep(self.servers.cache, (one.id for one in data.servers))
        for one in data.servers:
            server = self._server(one)
            server.members.cache.clear()
            # Only if someone wanted them before.
            if server.roles.cache:
                self._in_background(server.roles.fetch())
            if server.categories.cache:
                self._in_background(server.categories.fetch())

        _keep(self.channels.cache, (one.id for one in data.channels))
        for channel in data.channels:
            self._channel(channel).messages.cache.clear()

        self.presences.clear()
        for presence in data.presences:
            self.presences[presence.user_id] = read(Presence, presence)
        self.voice_states.clear()
        self._in_calls.clear()
        for state in data.voice_states:
            self._joined_call(VoiceState(self, state))

        self._send_presence()
        self._unsaid.clear()
        for own in tuple(self._own_voice.values()):
            self.set_voice_state(own)

    def _in_background(self, work: Coroutine[Any, Any, object]) -> None:
        """What nobody waits for may fail: it is fetched again when somebody asks."""

        async def quietly() -> None:
            try:
                await work
            except SlyngError:
                pass

        self._spawn("error", quietly())

    def _in_order(
        self, channel_id: str, first: Awaitable[object] | None, emit: Callable[[], None]
    ) -> None:
        """Events of a channel go out in order, also when a message first has to wait.

        Other channels don't wait along.
        """
        queue = self._queues.get(channel_id)
        if queue is None and first is None:
            return emit()
        rpc = self._open_rpc
        # It goes on when the message doesn't wait for it any longer, and fills the cache.
        found = None if first is None else asyncio.ensure_future(first)
        if found:
            self._tasks.add(found)
            found.add_done_callback(self._tasks.discard)

        async def turn() -> None:
            waiting: list[Awaitable[object]] = [queue] if queue else []
            if found:
                waiting.append(asyncio.wait({found}, timeout=AUTHOR_WAIT_MS / 1000))
            await asyncio.gather(*waiting, return_exceptions=True)
            if self._queues.get(channel_id) is asyncio.current_task():
                del self._queues[channel_id]
            if rpc is self._open_rpc:
                emit()

        task = self._queues[channel_id] = asyncio.create_task(turn())
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    def _look_up(self, message: Message) -> Awaitable[object] | None:
        """Bots check ``message.author.bot``, so it has to be right from the start."""
        missing: list[Awaitable[object]] = []

        def look(id: str, fetch: Callable[[], Awaitable[object]]) -> None:
            now = time.monotonic()
            if now - self._looked_up.get(id, float("-inf")) < LOOK_AGAIN_MS / 1000:
                return
            self._looked_up[id] = now

            async def find() -> None:
                try:
                    await fetch()
                except SlyngError:
                    return
                self._looked_up.pop(id, None)

            missing.append(find())

        async def find_direct() -> None:
            await self.channels.fetch_direct()
            if self._channel_by_id(message.channel_id).partial:
                raise SlyngError("not_found", "Not a direct message")

        if message.author.partial:
            look(message.author_id, message.author.fetch)
        # Most likely someone's first direct message.
        if message.channel.partial:
            look(message.channel_id, find_direct)
        return asyncio.gather(*missing) if missing else None

    def _message_create(self, frame: pb.ServerFrame) -> None:
        message = self._message(frame.message_create)
        message.channel.last_message_at = message.created_at
        self._in_order(
            message.channel_id,
            self._look_up(message),
            lambda: self._emit("message_create", message),
        )

    def _message_update(self, frame: pb.ServerFrame) -> None:
        data = frame.message_update
        channel = self.channels.cache.get(data.channel_id)
        known = channel.messages.cache.get(data.id) if channel else None
        before = known._clone() if known else None
        after = self._message(data)
        self._in_order(data.channel_id, None, lambda: self._emit("message_update", before, after))

    def _message_delete(self, frame: pb.ServerFrame) -> None:
        data = frame.message_delete
        channel = self._channel_by_id(data.channel_id)
        message = channel.messages.cache.pop(data.message_id, None)
        if message:
            message.deleted = True
        deleted = DeletedMessage(data.message_id, channel, message)
        self._in_order(data.channel_id, None, lambda: self._emit("message_delete", deleted))

    def _message_at(self, channel_id: str, message_id: str) -> tuple[TextChannel, Message | None]:
        channel = self._channel_by_id(channel_id)
        return channel, channel.messages.cache.get(message_id)

    def _reaction(
        self, data: pb.ReactionEvent, change: Literal[1, -1], via_bot: str | None
    ) -> None:
        channel, message = self._message_at(data.channel_id, data.message_id)
        kind, image_url = maybe(data, "kind"), maybe(data, "image_url")
        if message:
            now = next((one for one in message.reactions if one.value == data.value), None)
            if not now:
                now = Reaction(data.value, 0, False, kind, image_url)
                message.reactions.append(now)
            now.count += change
            if self.user and data.user_id == self.user.id:
                now.me = change == 1
            message.reactions = [one for one in message.reactions if one.count > 0]
        reaction = ReactionChange(
            data.message_id, channel, message, data.value, kind, image_url, via_bot
        )
        event = "message_reaction_add" if change == 1 else "message_reaction_remove"
        user = self._user(data.user_id)
        self._in_order(data.channel_id, None, lambda: self._emit(event, reaction, user))

    def _pin(self, data: pb.PinEvent, pinned: bool, via_bot: str | None) -> None:
        channel, message = self._message_at(data.channel_id, data.message_id)
        if message:
            message.pinned = pinned
        pinned_by = maybe(data, "pinned_by")
        pin = PinChange(data.message_id, channel, message, pinned_by, via_bot)
        event = "message_pin" if pinned else "message_unpin"
        self._in_order(data.channel_id, None, lambda: self._emit(event, pin))

    def _poll_update(self, frame: pb.ServerFrame) -> None:
        data = frame.poll_update
        channel, message = self._message_at(data.channel_id, data.message_id)
        results = poll_results(data.poll_results) if data.HasField("poll_results") else None
        ends_at = when(data.ends_at)
        if message and results:
            message.poll_results = results
        if message and message.poll and ends_at:
            message.poll.ends_at = ends_at
        poll = PollChange(data.message_id, channel, message, results, ends_at)
        self._in_order(data.channel_id, None, lambda: self._emit("poll_update", poll))

    def _typing_start(self, frame: pb.ServerFrame) -> None:
        data = frame.typing_start
        typing = Typing(self._channel_by_id(data.channel_id), self._user(data.user_id))
        self._emit("typing_start", typing)

    def _thread_update(self, frame: pb.ServerFrame) -> None:
        if not frame.thread_update.HasField("thread"):
            return
        thread = frame.thread_update.thread
        known = self.channels.cache.get(thread.id)
        before = known._clone() if isinstance(known, ThreadChannel) else None
        self._emit("thread_update", before, self._thread(thread))

    def _interaction_create(self, frame: pb.ServerFrame) -> None:
        interaction = interaction_from(self, frame.interaction_create)
        if interaction:
            self._emit("interaction_create", interaction)

    def _channel_update(self, frame: pb.ServerFrame) -> None:
        known = self.channels.cache.get(frame.channel_update.id)
        before = known._clone() if known else None
        self._emit("channel_update", before, self._channel(frame.channel_update))

    def _channel_delete(self, frame: pb.ServerFrame) -> None:
        channel = self._channel_by_id(frame.channel_delete.id)
        del self.channels.cache[channel.id]
        self._emit("channel_delete", channel)

    def _server_create(self, frame: pb.ServerFrame) -> None:
        """Tells only once the channels are there, so a bot can say hello."""
        is_new = frame.server_create.id not in self.servers.cache
        server = self._server(frame.server_create)
        if not is_new:
            return

        async def tell() -> None:
            try:
                await server.channels.fetch()
            except SlyngError:
                pass
            if self.servers.cache.get(server.id) is server:
                self._emit("server_create", server)

        self._spawn("server_create", tell())

    def _server_update(self, frame: pb.ServerFrame) -> None:
        known = self.servers.cache.get(frame.server_update.id)
        before = known._clone() if known else None
        self._emit("server_update", before, self._server(frame.server_update))

    def _server_delete(self, frame: pb.ServerFrame) -> None:
        server = self.servers.cache.get(frame.server_delete.server_id)
        if not server:
            return
        for id in server.channels.cache:
            del self.channels.cache[id]
        for id in server.voice_states:
            self._left_calls(id, lambda state: state.server_id == server.id)
        del self.servers.cache[server.id]
        self._emit("server_delete", server)

    def _presence_update(self, frame: pb.ServerFrame) -> None:
        after = read(Presence, frame.presence_update)
        before = self.presences.get(after.user_id)
        self.presences[after.user_id] = after
        self._emit("presence_update", before, after)

    def _user_update(self, frame: pb.ServerFrame) -> None:
        # Only says who. Someone the bot never saw doesn't need looking up.
        user = self.users.cache.get(frame.user_update.user_id)
        if not user or user.partial:
            return
        before = user._clone()

        async def tell(user: User) -> None:
            await user.fetch()
            self._emit("user_update", before, user)

        self._in_background(tell(user))

    def _user_id_change(self, frame: pb.ServerFrame) -> None:
        old, new = getattr(frame.user_id_change, "from"), frame.user_id_change.to
        self.users.cache.pop(old, None)
        self.presences.pop(old, None)
        self._left_calls(old)
        again: list[Awaitable[object]] = [
            server.members.fetch(new)
            for server in self.servers.cache.values()
            if server.members.cache.pop(old, None)
        ]
        user = self._user(new)

        async def tell() -> None:
            await asyncio.gather(user.fetch(), *again, return_exceptions=True)
            self._emit("user_id_change", UserIdChange(old, user))

        self._spawn("user_id_change", tell())

    # ── The bot's own calls ────────────────────────────────────────────────

    @property
    def voice_state(self) -> OwnVoiceState | None:
        """What the bot said about the call it joined last, of those it is in."""
        return next(reversed(self._own_voice.values()), None)

    def set_voice_state(self, state: OwnVoiceState | None) -> None:
        """Tells everyone about the bot in a call, and changes nothing about its others.

        ``channel.join()`` does it by itself. With None it is in none.
        """
        before = [state.channel_id] if state else list(self._own_voice)
        voice = pb.SetVoiceState()
        if state:
            self._own_voice[state.channel_id] = state
            voice = pb.SetVoiceState(**asdict(state), in_call=True)
        else:
            self._own_voice.clear()
        if not self._send(pb.ClientFrame(voice=voice)):
            self._unsaid.update(dict.fromkeys(before))

    def _say_voice(self) -> None:
        """What changed while the connection was away."""
        changed = tuple(self._unsaid)
        self._unsaid.clear()
        for channel_id in changed:
            state = self._own_voice.get(channel_id)
            if state:
                self.set_voice_state(state)
            else:
                self._say_left(channel_id)

    def _say_left(self, channel_id: str) -> None:
        # For the last one, in the words that sites from before 1.4 know too.
        others = bool(self._own_voice)
        voice = (
            pb.SetVoiceState(channel_id=channel_id, in_call=False) if others else pb.SetVoiceState()
        )
        if not self._send(pb.ClientFrame(voice=voice)):
            self._unsaid[channel_id] = None

    def _left_call(self, channel_id: str) -> None:
        self.calls.pop(channel_id, None)
        if self._own_voice.pop(channel_id, None):
            self._say_left(channel_id)

    async def _voice_token(
        self, channel_id: str, public_key: str, pq_key_hash: str
    ) -> pb.VoiceTokenResponse:
        """A way into a call. Asked for on every way back in, since these last a minute."""
        keys = {"public_key": public_key, "pq_key_hash": pq_key_hash}
        request = pb.VoiceTokenRequest(channel_id=channel_id, **keys)
        return await self._rpc.get_voice_token(request)

    async def _join_call(self, channel_id: str) -> Call:
        from .voice import Call

        rpc = self._rpc
        # One after the other, as the bot is in each channel once.
        async with self._joining.setdefault(channel_id, asyncio.Lock()):
            earlier = self.calls.get(channel_id)
            if earlier:
                # The server could take a goodbye after this for one from the new visit.
                await earlier.leave("joined again")
            call = await Call._join(self, channel_id)
            if self._open_rpc is not rpc:
                await call.leave("the bot disconnected")
                raise _closed()
            if call.is_closed:
                raise SlyngError("conflict", "The call ended at once")
            self.calls[channel_id] = call
            call._when_closed.append(lambda: self._left_call(channel_id))
            self.set_voice_state(OwnVoiceState(channel_id))
            return call

    def create_broadcast(self) -> Broadcast:
        """Something for any number of this client's calls to show, all at the same point.

        Needs the package ``slyng-bot-media``, and has to be called while the bot is running.
        """
        from .voice import Broadcast

        return Broadcast(self)

    def voice_states_of(self, user: Ref) -> list[VoiceState]:
        """Every call someone is in. More than one only for bots."""
        return list(self._in_calls.get(id_of(user), {}).values())

    def _voice_states_in(self, matches: Callable[[VoiceState], bool]) -> dict[str, VoiceState]:
        """By DID, for a channel or server."""
        every = [state for calls in self._in_calls.values() for state in calls.values()]
        return {state.user_id: state for state in every if matches(state)}

    def _joined_call(self, state: VoiceState) -> None:
        self._in_calls.setdefault(state.user_id, {})[state.channel_id] = state
        self.voice_states[state.user_id] = state

    def _left_calls(
        self, user_id: str, matches: Callable[[VoiceState], bool] = lambda _: True
    ) -> None:
        """Out of this call, or all of them."""
        calls = self._in_calls.pop(user_id, {})
        self.voice_states.pop(user_id, None)
        for state in calls.values():
            if not matches(state):
                self._joined_call(state)

    def _voice_state_update(self, frame: pb.ServerFrame) -> None:
        if not frame.voice_state_update.HasField("state"):
            return
        state = frame.voice_state_update.state
        left = frame.voice_state_update.action == "leave" or not state.channel_id
        user_id, channel_id = state.user_id, state.channel_id
        # Sites from before 1.4 don't say which one someone left.
        known = self._in_calls.get(user_id, {}) if channel_id else self.voice_states
        before = known.get(channel_id or user_id)
        after = VoiceState(self, state, left=left)
        if left:
            self._left_calls(user_id, lambda s: not channel_id or s.channel_id == channel_id)
        else:
            self._joined_call(after)
        self._emit("voice_state_update", before, after)

    # ── What only makes sense in a server the bot knows ────────────────────

    def _category_create(self, server: Server, frame: pb.ServerFrame) -> None:
        self._emit("category_create", server.categories._add(frame.category_create))

    def _category_update(self, server: Server, frame: pb.ServerFrame) -> None:
        known = server.categories.cache.get(frame.category_update.id)
        before = known._clone() if known else None
        self._emit("category_update", before, server.categories._add(frame.category_update))

    def _category_delete(self, server: Server, frame: pb.ServerFrame) -> None:
        id = frame.category_delete.id
        server.categories.cache.pop(id, None)
        self._emit("category_delete", DeletedCategory(id, server))

    def _role_create(self, server: Server, frame: pb.ServerFrame) -> None:
        self._emit("role_create", server.roles._add(frame.role_create))

    def _role_update(self, server: Server, frame: pb.ServerFrame) -> None:
        known = server.roles.cache.get(frame.role_update.id)
        before = known._clone() if known else None
        self._emit("role_update", before, server.roles._add(frame.role_update))

    def _role_delete(self, server: Server, frame: pb.ServerFrame) -> None:
        id = frame.role_delete.id
        self._emit("role_delete", server.roles.cache.pop(id, None) or Role(self, id))

    def _member_update(self, server: Server, frame: pb.ServerFrame) -> None:
        known = server.members.cache.get(frame.member_update.user_id)
        before = known._clone() if known else None
        after = server.members._add(frame.member_update)
        joined = after.joined_at.timestamp() if after.joined_at else 0
        age = datetime.now(timezone.utc).timestamp() - joined
        if not before and age < JUST_JOINED_MS / 1000:
            self._emit("member_join", after)
        else:
            self._emit("member_update", before, after)

    def _member_remove(self, server: Server, frame: pb.ServerFrame) -> None:
        id = frame.member_remove.user_id
        known = server.members.cache.pop(id, None)
        self._emit("member_leave", known or Member(self, pb.Member(user_id=id), server.id))


def _closed() -> SlyngError:
    return SlyngError("destroyed", "The client was closed")


def _keep(cache: dict[str, Any], ids: Iterable[str]) -> None:
    wanted = set(ids)
    for id in [id for id in cache if id not in wanted]:
        del cache[id]


Handler = Callable[[Client, pb.ServerFrame], None]


def _in_server(name: str, handle: Callable[[Client, Server, pb.ServerFrame], None]) -> Handler:
    def find(client: Client, frame: pb.ServerFrame) -> None:
        server = client.servers.cache.get(getattr(frame, name).server_id)
        if server:
            handle(client, server, frame)

    return find


def _tell(name: str) -> Callable[[Client, Server, pb.ServerFrame], None]:
    return lambda client, server, frame: client._emit(name, server)


def _via(frame: pb.ServerFrame) -> str | None:
    return cast("str | None", maybe(frame, "via_bot"))


_HANDLERS: dict[str, Handler] = {
    "message_create": Client._message_create,
    "message_update": Client._message_update,
    "message_delete": Client._message_delete,
    "reaction_add": lambda client, f: client._reaction(f.reaction_add, 1, _via(f)),
    "reaction_remove": lambda client, f: client._reaction(f.reaction_remove, -1, _via(f)),
    "pin_add": lambda client, f: client._pin(f.pin_add, True, _via(f)),
    "pin_remove": lambda client, f: client._pin(f.pin_remove, False, _via(f)),
    "poll_update": Client._poll_update,
    "typing_start": Client._typing_start,
    "thread_update": Client._thread_update,
    "interaction_create": Client._interaction_create,
    "grant_update": lambda client, f: client._grant_news(f.grant_update),
    "channel_create": lambda client, f: client._emit(
        "channel_create", client._channel(f.channel_create)
    ),
    "channel_update": Client._channel_update,
    "channel_delete": Client._channel_delete,
    "server_create": Client._server_create,
    "server_update": Client._server_update,
    "server_delete": Client._server_delete,
    "presence_update": Client._presence_update,
    "user_update": Client._user_update,
    "user_id_change": Client._user_id_change,
    "voice_state_update": Client._voice_state_update,
    "category_create": _in_server("category_create", Client._category_create),
    "category_update": _in_server("category_update", Client._category_update),
    "category_delete": _in_server("category_delete", Client._category_delete),
    "role_create": _in_server("role_create", Client._role_create),
    "role_update": _in_server("role_update", Client._role_update),
    "role_delete": _in_server("role_delete", Client._role_delete),
    "member_update": _in_server("member_update", Client._member_update),
    "member_remove": _in_server("member_remove", Client._member_remove),
    "invites_update": _in_server("invites_update", _tell("invites_update")),
    "emojis_update": _in_server("emojis_update", _tell("emojis_update")),
    "overrides_update": _in_server("overrides_update", _tell("overrides_update")),
}
