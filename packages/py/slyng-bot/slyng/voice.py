"""Calls: being in them, and playing files, streams and broadcasts there.

The work is done by the package ``slyng-bot-media``, which has to be installed too. Times are in
seconds throughout.
"""

from __future__ import annotations

import asyncio
import inspect
import json
import math
import os
import weakref
from collections.abc import AsyncIterable, AsyncIterator, Awaitable, Callable, Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from typing import (
    TYPE_CHECKING,
    Any,
    ClassVar,
    Literal,
    ParamSpec,
    Protocol,
    TypeAlias,
    TypedDict,
    TypeVar,
    Unpack,
    cast,
    get_args,
    overload,
)

from ._native import (
    NativeCall,
    NativeFeeder,
    NativeOutput,
    NativePending,
    NativePlayback,
    load_native,
)
from .errors import PlayerError, PlayerErrorCode, SlyngError

if TYPE_CHECKING:
    from .client import Client

__all__ = [
    "AudioDecoder",
    "AudioFrame",
    "AudioInfo",
    "Broadcast",
    "Call",
    "CallMember",
    "ControlPress",
    "FfmpegInput",
    "MediaInfo",
    "Output",
    "Picture",
    "PlayOptions",
    "PlaySource",
    "Player",
    "PlayerError",
    "PlayerErrorCode",
    "PlayerState",
    "SoundTrack",
    "SubtitleInfo",
    "Subtitles",
    "VideoFrame",
    "VideoInfo",
    "Viewers",
    "probe",
]

P = ParamSpec("P")
T = TypeVar("T")
Listener: TypeAlias = Callable[P, Awaitable[object] | object]
Decorator: TypeAlias = Callable[[Listener[P]], Listener[P]]

PlayerState = Literal["idle", "buffering", "playing", "paused"]
VideoCodec = Literal["vp8", "vp9", "h264"]
Source = Literal["microphone", "camera", "screen", "screen-audio", "unknown"]
AudioKind = Literal["main", "commentary", "description", "dub"]
SubtitleKind = Literal["subtitles", "captions", "forced"]
StreamControl = Literal["pause", "seek", "next", "previous"]
StreamAction = Literal["pause", "resume", "seek", "next", "previous"]


# ── What to play ───────────────────────────────────────────────────────────


class Readable(Protocol):
    """A file opened with ``"rb"``, or an ``asyncio.StreamReader``."""

    def read(self, size: int, /) -> bytes | Awaitable[bytes]: ...


@dataclass(frozen=True)
class FfmpegInput:
    """Arguments for ffmpeg, up to and with ``-i``. None of the rules for sources apply to it."""

    args: Sequence[str]


PlaySource: TypeAlias = str | os.PathLike[str] | FfmpegInput | Readable | AsyncIterable[bytes]
"""An address, a path, something to read from, or arguments for ffmpeg."""


@dataclass(frozen=True)
class Picture:
    """A version of the picture, made to fit in ``width`` and ``height`` and never bigger."""

    codec: VideoCodec = "vp8"
    width: int | None = None
    height: int | None = None
    """720 if neither is given."""
    fps: float = 30
    bitrate: int = 2_500_000
    """Bits per second."""


@dataclass(frozen=True)
class SoundTrack:
    """One of the source's sound tracks, and what viewers see in the menu."""

    index: int
    """Which one it is, as ``probe()`` numbers them."""
    language: str | None = None
    """Such as ``en`` or ``pt-BR``."""
    label: str | None = None
    kind: AudioKind | None = None


@dataclass(frozen=True)
class Subtitles:
    """Subtitles of the source with ``index``, or of a file or address of their own."""

    index: int | None = None
    source: str | None = None
    language: str | None = None
    label: str | None = None
    kind: SubtitleKind | None = None


class SourceRules(TypedDict, total=False):
    """What may be opened. Someone in a chat may have picked the address."""

    allow_files: bool
    """Allow paths and ``file:`` addresses. Only for what the bot itself picks."""
    allow_local: bool
    """Allow addresses on this computer and the network it is in."""
    user_agent: str | None
    """What to tell web servers we are."""
    ffmpeg: str | None
    """Where ffmpeg is, if not where the system looks for programs."""


class PlayOptions(SourceRules, total=False):
    """How to play something. All of it can be left out."""

    video: Sequence[Picture]
    """Versions of the picture for each viewer's app to choose from, instead of the one that
    ``width``, ``height``, ``fps`` and ``bitrate`` describe.
    """
    audio: Sequence[SoundTrack | AudioInfo]
    """Sound tracks to choose from, the usual one first. Default the first there is."""
    subtitles: Sequence[Subtitles | SubtitleInfo]
    """Subtitles to choose from. They have to be text."""
    width: int
    """The picture is made to fit in this, never bigger. Default 1280 by 720."""
    height: int
    fps: float
    """Default 30."""
    bitrate: int
    """Bits per second for the picture. Default 2.5 million."""
    audio_only: bool
    """Leave out the picture."""
    start: float
    """Where to start, in seconds. Not for live streams."""
    live: bool | None
    """Whether this happens now: it stays with the present after a stall, and viewers can go back
    in it by themselves. Found out by itself.
    """
    rewind: float | None
    """How many minutes each viewer may go back in a live stream, for themselves. 0 is not at all.
    Without this, it is up to them.
    """
    controls: Sequence[StreamControl]
    """Buttons that viewers get on the picture. Pressing one only causes ``control``, and you
    decide what comes of it. Without this there are none. ``pause`` and ``seek`` are left out for
    what can't do that.
    """


_OPTIONS = frozenset(PlayOptions.__annotations__)


def _wire(options: PlayOptions) -> str:
    """As JSON, the way Rust calls them."""
    unknown = set(options) - _OPTIONS
    if unknown:
        raise TypeError(f"There is no option called {min(unknown)!r}")

    def given(one: object) -> dict[str, object]:
        return {name: value for name, value in vars(one).items() if value is not None}

    wire: dict[str, object] = {}
    for name, value in options.items():
        if name in ("video", "audio", "subtitles"):
            wire[name] = [given(one) for one in cast(Sequence[object], value)]
        elif name == "controls":
            wire[name] = list(cast(Sequence[str], value or ()))
        elif name == "start":
            wire[name] = cast(float, value) * 1000
        elif value is not None:
            first, *rest = name.split("_")
            wire[first + "".join(part.title() for part in rest)] = value
    rewind = options.get("rewind")
    if rewind is not None and not (math.isfinite(rewind) and rewind >= 0):
        raise ValueError(
            "The minutes to go back can only be a number from 0. Without it, it is up to the viewer"
        )
    for control in options.get("controls") or ():
        if control not in get_args(StreamControl):
            raise ValueError(f"There is no control called {control!r}")
    return json.dumps(wire)


# ── What comes back ────────────────────────────────────────────────────────


@dataclass(frozen=True)
class CallMember:
    """Someone else in a call."""

    did: str
    has_key: bool
    """Their app can take part in the encryption."""
    ready: bool
    """They can be heard, and hear us."""


@dataclass(frozen=True)
class AudioFrame:
    """Someone's sound, already decrypted but still encoded."""

    did: str
    source: Source
    data: bytes
    """One Opus packet. ``AudioDecoder`` turns it into samples."""
    time: float
    """Only the difference between two of one track means anything."""


@dataclass(frozen=True)
class VideoFrame:
    """Someone's picture, already decrypted but still encoded."""

    did: str
    source: Source
    data: bytes
    """One VP8 frame."""
    time: float
    """Only the difference between two of one track means anything."""
    keyframe: bool


@dataclass(frozen=True)
class Viewers:
    """Someone in this call started to watch the picture, or the last one stopped."""

    call: Call
    watching: bool


@dataclass(frozen=True)
class ControlPress:
    """Someone pressed a button on the picture. Nothing has happened yet."""

    call: Call
    did: str
    """Who it was. Check whether they may."""
    action: StreamAction
    position: float | None = None
    """Where to, in seconds. Only for ``seek``."""


@dataclass(frozen=True)
class VideoInfo:
    index: int
    """Which one it is in the file."""
    codec: str
    width: int
    height: int
    fps: float
    """0 if the file doesn't say."""


@dataclass(frozen=True)
class AudioInfo:
    index: int
    codec: str
    channels: int
    language: str
    """Such as ``en``, or ``und`` if the file doesn't say."""
    label: str
    """What the file calls it, often nothing."""
    kind: AudioKind


@dataclass(frozen=True)
class SubtitleInfo:
    index: int
    codec: str
    language: str
    label: str
    kind: SubtitleKind
    text: bool
    """False for pictures of text, as on discs, which can't be sent."""


@dataclass(frozen=True)
class MediaInfo:
    """What is in a file or at an address."""

    duration: float | None
    """None for live streams."""
    video: list[VideoInfo]
    audio: list[AudioInfo]
    subtitles: list[SubtitleInfo]


# ── Between Python and Rust ────────────────────────────────────────────────


def _translated(error: RuntimeError) -> Exception:
    """Errors come with JSON as their text."""
    try:
        why = json.loads(str(error))
        code, message = why["code"], why["message"]
    except (ValueError, TypeError, KeyError):
        return error
    if code == "invalid":
        return ValueError(message)
    return PlayerError(code, message) if code else SlyngError("unavailable", message)


@contextmanager
def _errors() -> Iterator[None]:
    try:
        yield
    except RuntimeError as error:
        raise _translated(error) from None


class _Target(Protocol):
    def _happened(self, name: str, values: list[Any], data: bytes | None) -> None: ...


_MAX_AT_ONCE = 200
"""After so many events, whatever else the loop has to do gets its turn."""


class _Media:
    """Everything that happens in Rust waits in one queue until there is time for it here."""

    _of: ClassVar[weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, _Media]] = (
        weakref.WeakKeyDictionary()
    )

    @classmethod
    def here(cls) -> _Media:
        """That of the running loop."""
        loop = asyncio.get_running_loop()
        found = cls._of.get(loop)
        if not found:
            found = cls._of[loop] = cls(loop)
        return found

    def __init__(self, loop: asyncio.AbstractEventLoop) -> None:
        self.native = load_native()
        self._targets: weakref.WeakValueDictionary[int, _Target] = weakref.WeakValueDictionary()
        """Nobody else may hold on to what isn't doing anything."""
        self._busy: set[_Target] = set()
        self._waiting: dict[int, asyncio.Future[None]] = {}
        self._taking: tuple[Call, Playback] | None = None
        """The call that something else is coming on in right now, and what that is."""
        own, its_loop = weakref.ref(self), weakref.ref(loop)
        self._loop = its_loop

        def deliver() -> None:
            if media := own():
                media.deliver()

        def wake() -> None:
            loop = its_loop()
            # It may close in between, and then nobody is left to hear of it.
            if loop and not loop.is_closed():
                loop.call_soon_threadsafe(deliver)

        self.host = self.native.Host(wake)
        self._is_coming_back = False

    def add(self, target: _Target) -> int:
        key = self.host.key()
        self._targets[key] = target
        return key

    def find(self, key: int | None) -> _Target | None:
        return None if key is None else self._targets.get(key)

    def keep(self, target: _Target, is_busy: bool) -> None:
        """Keeps it for as long as it is busy."""
        if is_busy:
            self._busy.add(target)
        else:
            self._busy.discard(target)

    def deliver(self, most: int = _MAX_AT_ONCE) -> None:
        is_through = False
        try:
            for _ in range(most):
                if not self._next():
                    is_through = True
                    break
        finally:
            # Also if one of them failed: the others still get theirs.
            loop = self._loop()
            if not is_through and not self._is_coming_back and loop and not loop.is_closed():
                self._is_coming_back = True
                loop.call_soon(self._come_back)

    def _come_back(self) -> None:
        self._is_coming_back = False
        self.deliver()

    def _next(self) -> bool:
        """False if there is nothing."""
        event = self.host.take()
        if not event:
            return False
        key, name, values, data = event
        if name == "done":
            waiting = self._waiting.pop(key, None)
            if waiting and not waiting.done():
                waiting.set_result(None)
        elif target := self._targets.get(key):
            target._happened(name, json.loads(values), data)
        return True

    def now(self, work: Callable[[], T]) -> T:
        """Does this, and tells everyone what came of it before going on."""
        try:
            with _errors():
                return work()
        finally:
            self.deliver(self.host.waiting() + 1)

    def begin(self, work: Callable[[int], NativePending]) -> Awaitable[object]:
        """What takes effect at once, but takes a while to finish."""
        done = self.host.key()
        future = self._waiting[done] = asyncio.get_running_loop().create_future()
        try:
            pending = self.now(lambda: work(done))
        except BaseException:
            self._waiting.pop(done, None)
            raise

        async def finish() -> object:
            await future
            with _errors():
                return pending.take()

        return finish()

    async def feed(self, feeder: NativeFeeder, data: bytes) -> bool:
        """False once nobody wants any more."""
        return bool(await self.begin(lambda done: self.host.feed(done, feeder, data)))

    @contextmanager
    def taking(self, call: Call, by: Playback) -> Iterator[None]:
        """Whoever hears that theirs is over can't take the call back before the next is in it."""
        before = self._taking
        if before and before[0] is call and before[1] is not by:
            raise PlayerError("stopped", "Something else came on")
        self._taking = (call, by)
        try:
            yield
        finally:
            self._taking = before


def _call(client: Client, event: str, listener: Callable[..., object], *args: object) -> None:
    """What goes wrong in it is for the client's ``error`` event, and nobody else's problem."""
    try:
        result = listener(*args)
    except Exception as error:
        client._failed(event, error)
    else:
        if inspect.isawaitable(result):
            client._spawn(event, result)


class _Events:
    """Has events that functions can listen to."""

    _names: frozenset[str]

    def __init__(self, client: Client, media: _Media) -> None:
        self._client = client
        self._media = media
        self._listeners: dict[str, list[Callable[..., object]]] = {}

    def _on(self, event: str, listener: Callable[..., object] | None) -> Any:
        if event not in self._names:
            raise ValueError(f"There is no event called {event!r}")
        if listener is None:
            return lambda listener: self._on(event, listener)
        self._listeners.setdefault(event, []).append(listener)
        self._heard()
        return listener

    def off(self, event: str, listener: Callable[..., object]) -> None:
        """Stops calling a function."""
        listeners = self._listeners.get(event, [])
        if listener in listeners:
            listeners.remove(listener)
            self._heard()

    def _heard(self) -> None:
        """Someone listens to something, or doesn't anymore."""

    def _emit(self, event: str, *args: object) -> None:
        for listener in tuple(self._listeners.get(event, ())):
            _call(self._client, event, listener, *args)


# ── Players ────────────────────────────────────────────────────────────────


async def _chunks(source: Any) -> AsyncIterator[bytes]:
    if not hasattr(source, "read"):
        async for chunk in source:
            yield bytes(chunk)
        return
    waits = inspect.iscoroutinefunction(source.read)
    while True:
        # A file of Python's own has everything else wait for the disk, so not here.
        chunk = await (source.read(65536) if waits else asyncio.to_thread(source.read, 65536))
        if not chunk:
            return
        yield bytes(chunk)


async def _feed(media: _Media, source: object, feeder: NativeFeeder) -> None:
    """Hands over what a file or stream has, as fast as it is wanted."""
    try:
        async for chunk in _chunks(source):
            if not await media.feed(feeder, chunk):
                break
    finally:
        # If it broke off, that is the end of it as far as ffmpeg can tell.
        feeder.end()


class Playback(_Events):
    """What a ``Player`` and a ``Broadcast`` have in common."""

    _names = frozenset(
        {
            *("playing", "paused", "buffering", "ended", "error", "seeked"),
            *("source_change", "attached", "detached", "viewers", "control"),
        }
    )
    _native: NativePlayback

    def __init__(self, client: Client, media: _Media) -> None:
        super().__init__(client, media)
        self._put_on: dict[int, PlaySource] = {}

    @overload
    def on(self, event: Literal["playing", "paused", "buffering", "ended"], /) -> Decorator[[]]: ...
    @overload
    def on(
        self,
        event: Literal["playing", "paused", "buffering", "ended"],
        listener: Listener[[]],
        /,
    ) -> Listener[[]]: ...
    @overload
    def on(self, event: Literal["error"], /) -> Decorator[[PlayerError]]: ...
    @overload
    def on(
        self, event: Literal["error"], listener: Listener[[PlayerError]], /
    ) -> Listener[[PlayerError]]: ...
    @overload
    def on(self, event: Literal["seeked"], /) -> Decorator[[float]]: ...
    @overload
    def on(self, event: Literal["seeked"], listener: Listener[[float]], /) -> Listener[[float]]: ...
    @overload
    def on(self, event: Literal["source_change"], /) -> Decorator[[PlaySource | None]]: ...
    @overload
    def on(
        self, event: Literal["source_change"], listener: Listener[[PlaySource | None]], /
    ) -> Listener[[PlaySource | None]]: ...
    @overload
    def on(self, event: Literal["attached"], /) -> Decorator[[Call]]: ...
    @overload
    def on(self, event: Literal["attached"], listener: Listener[[Call]], /) -> Listener[[Call]]: ...
    @overload
    def on(self, event: Literal["detached"], /) -> Decorator[[Call, PlayerError | None]]: ...
    @overload
    def on(
        self, event: Literal["detached"], listener: Listener[[Call, PlayerError | None]], /
    ) -> Listener[[Call, PlayerError | None]]: ...
    @overload
    def on(self, event: Literal["viewers"], /) -> Decorator[[Viewers]]: ...
    @overload
    def on(
        self, event: Literal["viewers"], listener: Listener[[Viewers]], /
    ) -> Listener[[Viewers]]: ...
    @overload
    def on(self, event: Literal["control"], /) -> Decorator[[ControlPress]]: ...
    @overload
    def on(
        self, event: Literal["control"], listener: Listener[[ControlPress]], /
    ) -> Listener[[ControlPress]]: ...
    def on(self, event: str, listener: Any = None, /) -> Any:
        """Calls a function whenever something happens.

        - ``playing``, ``paused`` and ``buffering``: the state changed.
        - ``ended``: played to the end. Not after ``stop()``.
        - ``error``: it broke off for good. If it never starts, only ``play()`` raises.
        - ``seeked``: ``seek()`` was called, to this position.
        - ``source_change``: something else was put on, or None.
        - ``attached`` and ``detached``: a call gets this, or doesn't anymore. The second has an
          error if nobody asked for that.
        - ``viewers``: someone in a call started to watch, or the last one stopped.
        - ``control``: someone pressed one of the ``controls``. It is up to you whether they may.
        """
        return self._on(event, listener)

    def _happened(self, name: str, values: list[Any], data: bytes | None) -> None:
        def why(raw: dict[str, Any]) -> PlayerError:
            return PlayerError(raw["code"], raw["message"])

        native = self._native
        self._media.keep(self, native.source is not None or bool(native.calls))
        if name in ("attached", "detached", "viewers", "control"):
            call = self._media.find(values[0])
            if not isinstance(call, Call):
                return
            if name == "attached":
                self._emit(name, call)
            elif name == "detached":
                self._emit(name, call, why(values[1]) if values[1] else None)
            elif name == "control":
                _, did, action, to = values
                self._emit(name, ControlPress(call, did, action, None if to is None else to / 1000))
            else:
                self._emit(name, Viewers(call, values[1]))
        elif name == "error":
            error = why(values[0])
            if self._listeners.get(name):
                self._emit(name, error)
            else:
                self._client._failed("player", error)
        elif name == "seeked":
            self._emit(name, values[0] / 1000)
        elif name == "sourceChange":
            source = self._put_on.get(values[0]) if values[0] is not None else None
            current = native.source
            for tag in [tag for tag in self._put_on if tag != current]:
                del self._put_on[tag]
            self._emit("source_change", source)
        else:
            self._emit(name)

    @property
    def state(self) -> PlayerState:
        return cast(PlayerState, self._native.state)

    @property
    def source(self) -> PlaySource | None:
        """What ``play()`` was given. An address may have a password in it."""
        tag = self._native.source
        return None if tag is None else self._put_on.get(tag)

    @property
    def position(self) -> float:
        """In seconds."""
        return self._native.position / 1000

    @property
    def duration(self) -> float | None:
        """In seconds. None for live streams, and until known."""
        duration = self._native.duration
        return None if duration is None else duration / 1000

    @property
    def is_live(self) -> bool:
        return self._native.is_live

    @property
    def can_seek(self) -> bool:
        """Whether ``seek()`` works with what is on. Not for live streams, nor before it starts."""
        return self._native.can_seek

    @property
    def can_pause(self) -> bool:
        """Whether ``pause()`` works with what is on.

        Something live can only be paused if it has an address to open again at the present.
        """
        return self._native.can_pause

    @property
    def volume(self) -> float:
        """1 is as loud as the source."""
        return self._native.volume

    def set_volume(self, volume: float) -> None:
        """From 0 to 2. Works right away."""
        self._media.now(lambda: self._native.set_volume(volume))

    def is_watched(self, call: Call | None = None) -> bool:
        """Whether someone watches the picture, in this call or in any."""
        return self._native.is_watched(call._native if call else None)

    async def play(self, source: PlaySource, **options: Unpack[PlayOptions]) -> None:
        """Plays this instead of whatever is on. Returns when it starts.

        Raises a ``PlayerError`` if it can't.
        """
        await self._play(source, options)

    def _play(self, source: PlaySource, options: PlayOptions) -> Awaitable[object]:
        media, native = self._media, self._native
        wire = _wire(options)
        address: str | None = None
        args: list[str] | None = None
        feeder: NativeFeeder | None = None
        if isinstance(source, str | os.PathLike):
            address = os.fspath(source)
        elif isinstance(source, FfmpegInput):
            args = list(source.args)
        elif hasattr(source, "read") or hasattr(source, "__aiter__"):
            feeder = media.native.Feeder()
        else:
            raise TypeError(f"{type(source).__name__} can't be played")
        tag = media.host.key()
        self._put_on[tag] = source
        started = media.begin(
            lambda done: media.host.play(done, native, tag, wire, address, args, feeder)
        )
        if feeder:
            self._client._spawn("player", _feed(media, source, feeder))
        return started

    def pause(self) -> None:
        """A live stream comes back at the present, anything else where it was.

        Raises ``not_pausable`` if neither is possible.
        """
        self._media.now(self._native.pause)

    def resume(self) -> None:
        self._media.now(self._native.resume)

    def seek(self, position: float) -> None:
        """To a position in seconds. Only for files and recordings, or raises ``not_seekable``."""
        self._media.now(lambda: self._native.seek(position * 1000))

    async def stop(self) -> None:
        """Nothing is on anymore."""
        media = self._media
        await media.begin(lambda done: media.host.stop(done, self._native))


class Player(Playback):
    """Plays things in one call, with a position of its own. Made with ``call.player``."""

    def __init__(self, call: Call) -> None:
        super().__init__(call._client, call._media)
        self.call = call
        self._native = self._media.host.player(self._media.add(self), call._native)

    async def play(self, source: PlaySource, **options: Unpack[PlayOptions]) -> None:
        """Plays this instead of whatever is on in the call, also instead of a broadcast.

        Returns when it starts, and raises a ``PlayerError`` if it can't.
        """
        with self._media.taking(self.call, self):
            started = self._play(source, options)
        await started


class Broadcast(Playback):
    """Something for any number of calls to show, all at the same point.

    Made with ``client.create_broadcast()``. Goes on without any calls.
    """

    def __init__(self, client: Client) -> None:
        super().__init__(client, _Media.here())
        self._native = self._media.host.broadcast(self._media.add(self))

    @property
    def calls(self) -> list[Call]:
        """Those that show this."""
        found = [self._media.find(key) for key in self._native.calls]
        return [call for call in found if isinstance(call, Call)]

    def attach(self, call: Call) -> None:
        """Shows it in this call too, instead of whatever is on there."""
        with self._media.taking(call, self):
            self._media.now(lambda: self._native.attach(call._native))

    async def detach(self, call: Call) -> None:
        """Takes it off this call. The others don't notice, and the bot stays in the call."""
        media = self._media
        await media.begin(lambda done: media.host.detach(done, self._native, call._native))


# ── Calls ──────────────────────────────────────────────────────────────────


class Output:
    """Sends encoded frames in a call."""

    def __init__(
        self,
        client: Client,
        media: _Media,
        on_watched: Callable[[bool], object] | None = None,
        on_keyframe_needed: Callable[[], object] | None = None,
    ) -> None:
        self._client = client
        self._media = media
        self._on_watched = on_watched
        self._on_keyframe_needed = on_keyframe_needed
        self._native: NativeOutput | None = None

    def _happened(self, name: str, values: list[Any], data: bytes | None) -> None:
        if name == "watched" and self._on_watched:
            _call(self._client, "on_watched", self._on_watched, values[0])
        elif name == "keyframeNeeded" and self._on_keyframe_needed:
            _call(self._client, "on_keyframe_needed", self._on_keyframe_needed)

    def write(self, frame: bytes, time: float) -> None:
        """``time`` is in seconds and has to go up."""
        if self._native:
            self._native.write(frame, time * 1000)

    async def close(self) -> None:
        native, self._native = self._native, None
        if native:
            media = self._media
            await media.begin(lambda done: media.host.close(done, native))
            media.keep(self, False)


class Call(_Events):
    """An encrypted call that the bot is in. ``await channel.join()`` makes one."""

    _names = frozenset(
        {"members", "code", "audio", "video", "reconnecting", "reconnected", "closed"}
    )
    _native: NativeCall

    def __init__(self, client: Client, channel_id: str) -> None:
        super().__init__(client, _Media.here())
        self.channel_id = channel_id
        self._key = self._media.add(self)
        self._player: Player | None = None
        self._outputs: set[Output] = set()
        self._refusal: Exception | None = None
        self._when_closed: list[Callable[[], object]] = []

    @classmethod
    async def _join(cls, client: Client, channel_id: str) -> Call:
        call = cls(client, channel_id)
        media = call._media
        media.keep(call, True)
        joining = asyncio.ensure_future(
            media.begin(lambda done: media.host.join(done, call._key, channel_id, False, False))
        )
        try:
            call._native = cast(NativeCall, await asyncio.shield(joining))
        except asyncio.CancelledError:

            def leave(joined: asyncio.Future[object]) -> None:
                if not joined.cancelled() and not joined.exception():
                    cast(NativeCall, joined.result()).leave("nobody waited for it")
                media.keep(call, False)

            joining.add_done_callback(leave)
            raise
        except Exception as error:
            media.keep(call, False)
            raise call._refusal or error from None
        call._heard()
        return call

    @overload
    def on(self, event: Literal["members"], /) -> Decorator[[list[CallMember]]]: ...
    @overload
    def on(
        self, event: Literal["members"], listener: Listener[[list[CallMember]]], /
    ) -> Listener[[list[CallMember]]]: ...
    @overload
    def on(self, event: Literal["code"], /) -> Decorator[[list[str]]]: ...
    @overload
    def on(
        self, event: Literal["code"], listener: Listener[[list[str]]], /
    ) -> Listener[[list[str]]]: ...
    @overload
    def on(self, event: Literal["audio"], /) -> Decorator[[AudioFrame]]: ...
    @overload
    def on(
        self, event: Literal["audio"], listener: Listener[[AudioFrame]], /
    ) -> Listener[[AudioFrame]]: ...
    @overload
    def on(self, event: Literal["video"], /) -> Decorator[[VideoFrame]]: ...
    @overload
    def on(
        self, event: Literal["video"], listener: Listener[[VideoFrame]], /
    ) -> Listener[[VideoFrame]]: ...
    @overload
    def on(self, event: Literal["reconnecting", "closed"], /) -> Decorator[[str]]: ...
    @overload
    def on(
        self, event: Literal["reconnecting", "closed"], listener: Listener[[str]], /
    ) -> Listener[[str]]: ...
    @overload
    def on(self, event: Literal["reconnected"], /) -> Decorator[[]]: ...
    @overload
    def on(self, event: Literal["reconnected"], listener: Listener[[]], /) -> Listener[[]]: ...
    def on(self, event: str, listener: Any = None, /) -> Any:
        """Calls a function whenever something happens.

        - ``members``: someone came, went, or can now be heard.
        - ``code``: the digits everyone in the call should be seeing.
        - ``audio`` and ``video``: what people send. It is only sent to the bot while something
          listens to these.
        - ``reconnecting``: the connection broke. Nothing gets through until ``reconnected``.
        - ``closed``: the bot is out of the call for good, by its own choice or not.

        ``reconnecting`` and ``closed`` come with the reason.
        """
        return self._on(event, listener)

    def _heard(self) -> None:
        if hasattr(self, "_native"):
            heard = [bool(self._listeners.get(name)) for name in ("audio", "video")]
            self._native.listen(*heard)

    def _happened(self, name: str, values: list[Any], data: bytes | None) -> None:
        if name == "access":
            id, public_key, pq_key_hash = values
            self._client._spawn("call", self._let_in(id, public_key, pq_key_hash))
            return
        if name in ("audio", "video"):
            about = values[0]
            common = (about["did"], about["source"], data or b"", about["time"] / 1000)
            if name == "audio":
                self._emit(name, AudioFrame(*common))
            else:
                self._emit(name, VideoFrame(*common, about["keyframe"]))
            return
        if name == "members":
            values = [_members(values[0])]
        elif name == "closed":
            for output in self._outputs:
                self._media.keep(output, False)
            self._outputs.clear()
            self._media.keep(self, False)
            for run in self._when_closed:
                run()
        self._emit(name, *values)

    async def _let_in(self, id: int, public_key: str, pq_key_hash: str) -> None:
        host = self._media.host
        try:
            way = await self._client._voice_token(self.channel_id, public_key, pq_key_hash)
        except BaseException as error:
            code = error.code if isinstance(error, SlyngError) else None
            host.refuse(id, code, str(error))
            if not isinstance(error, Exception):
                raise
            self._refusal = error
        else:
            host.answer(id, way.url, way.token)

    @property
    def did(self) -> str:
        """Who the bot is in the call."""
        return self._native.did

    @property
    def is_connected(self) -> bool:
        """False while getting back in after losing the connection, and at the end."""
        return self._native.is_connected

    @property
    def is_closed(self) -> bool:
        """Out of it for good."""
        return self._native.is_closed

    @property
    def members(self) -> list[CallMember]:
        """Everyone else in the call."""
        return _members(json.loads(self._native.members))

    @property
    def code(self) -> list[str]:
        """Empty until someone else is here."""
        return self._native.code

    @property
    def undecryptable(self) -> int:
        """Frames that arrived but that the bot had no key for."""
        return self._native.undecryptable

    async def leave(self, reason: str = "left") -> None:
        """Out at once. Returns when the server knows. ``reason`` is only for ``closed``."""
        media = self._media
        await media.begin(lambda done: media.host.leave_and_wait(done, self._native, reason))

    # What is on here. These act on this call alone, also while it shows a broadcast.

    @property
    def player(self) -> Player:
        """The player of this call, with a position of its own whatever plays elsewhere."""
        if not self._player:
            self._player = Player(self)
        return self._player

    @property
    def _source(self) -> Playback:
        showing = self._media.find(self._native.showing)
        return showing if isinstance(showing, Playback) else self.player

    @property
    def broadcast(self) -> Broadcast | None:
        """The broadcast this call shows, if it shows one."""
        source = self._source
        return source if isinstance(source, Broadcast) else None

    async def play(self, source: PlaySource, **options: Unpack[PlayOptions]) -> None:
        """Plays this here, and nowhere else. The same as ``call.player.play()``."""
        await self.player.play(source, **options)

    @property
    def player_state(self) -> PlayerState:
        """What is on here: ``paused`` also if only this call is."""
        return cast(PlayerState, self._native.player_state)

    @property
    def position(self) -> float:
        """In seconds."""
        return self._source.position

    @property
    def is_live(self) -> bool:
        return self._source.is_live

    @property
    def can_pause(self) -> bool:
        return self._native.can_pause

    @property
    def can_seek(self) -> bool:
        """Not in a broadcast: everyone it goes to is at the same point."""
        return self._native.can_seek

    def pause(self) -> None:
        """A broadcast goes on without this call."""
        self._media.now(self._native.pause)

    def resume(self) -> None:
        """Back to where the broadcast is by now.

        Anything else goes on as ``player.resume()`` says.
        """
        self._media.now(self._native.resume)

    def seek(self, position: float) -> None:
        """To a position in seconds. Raises ``shared`` while this call shows a broadcast."""
        self._media.now(lambda: self._native.seek(position * 1000))

    async def stop(self) -> None:
        """Nothing is on here anymore.

        A broadcast goes on elsewhere, and the bot stays in the call.
        """
        broadcast = self.broadcast
        if broadcast:
            await broadcast.detach(self)
        else:
            await self._source.stop()

    async def publish_video(
        self,
        width: int,
        height: int,
        *,
        codec: VideoCodec = "vp8",
        bitrate: int = 0,
        on_watched: Callable[[bool], object] | None = None,
        on_keyframe_needed: Callable[[], object] | None = None,
    ) -> Output:
        """Shares a picture, the way people share their screen. Takes encoded frames.

        :param bitrate: Bits per second, as a hint for the server.
        :param on_watched: Whether anyone in the call is watching. If not, there is no need to send.
        :param on_keyframe_needed: Someone can't show anything until the next keyframe.
        """
        output = Output(self._client, self._media, on_watched, on_keyframe_needed)
        return await self._publish(output, codec, "video", width, height, bitrate)

    async def publish_audio(self) -> Output:
        """The sound that goes with it. Takes Opus packets."""
        return await self._publish(Output(self._client, self._media), "opus", "audio", 0, 0, 0)

    async def _publish(
        self, output: Output, codec: str, name: str, width: int, height: int, bitrate: int
    ) -> Output:
        media, key = self._media, self._media.add(output)
        media.keep(output, True)
        self._outputs.add(output)
        try:
            made = await media.begin(
                lambda done: media.host.publish(
                    done, self._native, key, codec, name, width, height, bitrate
                )
            )
        except BaseException:
            media.keep(output, False)
            self._outputs.discard(output)
            raise
        output._native = cast(NativeOutput, made)
        return output


def _members(raw: list[dict[str, Any]]) -> list[CallMember]:
    return [CallMember(one["did"], one["hasKey"], one["ready"]) for one in raw]


# ── Without a call ─────────────────────────────────────────────────────────


async def probe(source: str | os.PathLike[str], **rules: Unpack[SourceRules]) -> MediaInfo:
    """Says what is in a file or at an address, before playing it.

    The same rules apply as for playing it, and it raises the same errors.
    """
    media = _Media.here()
    allow_files, allow_local = rules.get("allow_files", False), rules.get("allow_local", False)
    user_agent, ffmpeg = rules.get("user_agent"), rules.get("ffmpeg")
    found = await media.begin(
        lambda done: media.host.probe(
            done, os.fspath(source), allow_files, allow_local, user_agent, ffmpeg
        )
    )
    info = json.loads(cast(str, found))
    return MediaInfo(
        duration=None if info["duration"] is None else info["duration"] / 1000,
        video=[VideoInfo(**one) for one in info["video"]],
        audio=[AudioInfo(**one) for one in info["audio"]],
        subtitles=[SubtitleInfo(**one) for one in info["subtitles"]],
    )


class AudioDecoder:
    """Turns someone's Opus packets into samples. Each track needs its own."""

    def __init__(self) -> None:
        self._native = load_native().Decoder()

    def decode(self, packet: bytes) -> bytes:
        """16 bit samples at 48 kHz, left and right in turn. Empty if the packet makes no sense."""
        return self._native.decode(packet) or b""
