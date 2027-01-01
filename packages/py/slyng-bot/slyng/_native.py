"""Loads ``slyng-bot-media``, which does calls in Rust for those who have it."""

from __future__ import annotations

from importlib import import_module, metadata
from typing import Protocol, cast

from .errors import SlyngError

NAME = "slyng-bot-media"


class NativePending(Protocol):
    def take(self) -> object: ...


class NativeOutput(Protocol):
    def write(self, data: bytes, time: float, /) -> None: ...


class NativeFeeder(Protocol):
    def end(self) -> None: ...


class NativeCall(Protocol):
    """JSON is what ``members`` and ``stats`` are."""

    did: str
    is_connected: bool
    is_closed: bool
    members: str
    code: list[str]
    undecryptable: int
    stats: str
    showing: int | None
    player_state: str
    can_pause: bool
    can_seek: bool

    def listen(self, audio: bool, video: bool, /) -> None: ...
    def leave(self, reason: str, /) -> None: ...
    def break_off(self, all: bool, /) -> None: ...
    def pause(self) -> None: ...
    def resume(self) -> None: ...
    def seek(self, position: float, /) -> None: ...


class NativePlayback(Protocol):
    state: str
    source: int | None
    position: float
    duration: float | None
    is_live: bool
    can_seek: bool
    can_pause: bool
    volume: float
    calls: list[int]

    def is_watched(self, call: NativeCall | None = None, /) -> bool: ...
    def set_volume(self, volume: float, /) -> None: ...
    def pause(self) -> None: ...
    def resume(self) -> None: ...
    def seek(self, position: float, /) -> None: ...
    def attach(self, call: NativeCall, /) -> None: ...


class NativeHost(Protocol):
    """``done`` is the key of the event that says when something can be taken."""

    def key(self) -> int: ...
    def take(self) -> tuple[int, str, str, bytes | None] | None:
        """Has to be called until there is nothing, or Rust doesn't say when there is more."""

    def waiting(self) -> int: ...
    def answer(self, id: int, url: str, token: str, /) -> None: ...
    def refuse(self, id: int, code: str | None, message: str, /) -> None: ...
    def join(
        self, done: int, key: int, channel_id: str, audio: bool, video: bool, /
    ) -> NativePending: ...
    def player(self, key: int, call: NativeCall, /) -> NativePlayback: ...
    def broadcast(self, key: int, /) -> NativePlayback: ...
    def publish(
        self,
        done: int,
        call: NativeCall,
        key: int,
        codec: str,
        name: str,
        width: int,
        height: int,
        bitrate: int,
        /,
    ) -> NativePending: ...
    def close(self, done: int, output: NativeOutput, /) -> NativePending: ...
    def leave_and_wait(self, done: int, call: NativeCall, reason: str, /) -> NativePending: ...
    def play(
        self,
        done: int,
        playback: NativePlayback,
        tag: int,
        options: str,
        address: str | None,
        input: list[str] | None,
        feeder: NativeFeeder | None,
        /,
    ) -> NativePending: ...
    def stop(self, done: int, playback: NativePlayback, /) -> NativePending: ...
    def detach(self, done: int, playback: NativePlayback, call: NativeCall, /) -> NativePending: ...
    def feed(self, done: int, feeder: NativeFeeder, data: bytes, /) -> NativePending: ...
    def probe(
        self,
        done: int,
        source: str,
        allow_files: bool,
        allow_local: bool,
        user_agent: str | None,
        ffmpeg: str | None,
        /,
    ) -> NativePending: ...


class NativeDecoder(Protocol):
    def decode(self, packet: bytes, /) -> bytes | None: ...


class NativeModule(Protocol):
    def Host(self, wake: object, /) -> NativeHost: ...
    def Feeder(self) -> NativeFeeder: ...
    def Decoder(self) -> NativeDecoder: ...


def load_native() -> NativeModule:
    """Python itself remembers what was loaded."""
    try:
        found = import_module("slyng_bot_media")
    except ImportError as error:
        why = f"Calls need the package {NAME}, which can't be loaded: {error}"
        raise SlyngError("voice_unavailable", why) from error
    theirs, ours = metadata.version(NAME), metadata.version("slyng-bot")
    if theirs != ours:
        why = f"{NAME} is version {theirs} and slyng-bot {ours}, which have to be the same"
        raise SlyngError("voice_unavailable", why)
    return cast(NativeModule, found)
