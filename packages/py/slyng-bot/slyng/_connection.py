from __future__ import annotations

import asyncio
import random
from contextlib import suppress
from typing import Protocol

import grpc

from . import _core as core
from ._proto import bot_pb2 as pb
from ._rpc import Rpc, Stream
from ._tables import BACKOFF_MS, GOODBYE_MS, HEARTBEAT_MS, MAX_BACKOFF_MS, SILENCE_MS
from .errors import from_failure


class Timing:
    """How often things happen, shorter in the tests."""

    heartbeat_ms: float = HEARTBEAT_MS
    silence_ms: float = SILENCE_MS
    backoff_ms: float = BACKOFF_MS
    max_backoff_ms: float = MAX_BACKOFF_MS
    key_again_ms: float = 5_000
    """After the bot's own key couldn't be looked up. Until then it signs nothing."""


class Handlers(Protocol):
    def _event(self, name: str, frame: pb.ServerFrame) -> None: ...
    def _resumed(self, replayed: bool) -> None:
        """The stream is up. False when events were missed, and ``ready`` came again."""

    def _reconnecting(self, attempt: int, delay_ms: float) -> None: ...


class Connection:
    """Keeps the event stream going. The core knows where it left off, and when to try again."""

    def __init__(self, rpc: Rpc, on: Handlers) -> None:
        self._rpc = rpc
        self._on = on
        self._stop = asyncio.Event()
        self._outbox: asyncio.Queue[pb.ClientFrame] = asyncio.Queue()
        self.open = False

    async def run(self) -> None:
        """Until ``close()``. Raises when there is no use trying again."""
        session = core.Session(Timing.silence_ms, Timing.backoff_ms, Timing.max_backoff_ms)
        while not self._stop.is_set():
            ending = await self._connect(session)
            if ending is None:
                return
            then = session.ended(ending, random.random())
            if isinstance(then, core.Failure):
                raise from_failure(then, "Connect" if ending[0] == "refused" else None)
            self._on._reconnecting(then.attempt, then.delay)
            with suppress(TimeoutError):
                await asyncio.wait_for(self._stop.wait(), then.delay / 1000)

    def send(self, frame: pb.ClientFrame) -> bool:
        """Dropped while there is no connection: it would be out of date afterwards."""
        if self.open:
            self._outbox.put_nowait(frame)
        return self.open

    def close(self) -> None:
        """``run()`` says goodbye and ends."""
        self._stop.set()
        self.open = False

    async def _connect(self, session: core.Session) -> core.Ending | None:
        """How the stream ended, or None after ``close()``."""
        stream = self._rpc.connect()
        self._outbox = asyncio.Queue()
        resume = session.hello(core.now())
        id, last = resume or (None, None)
        self._outbox.put_nowait(pb.ClientFrame(hello=pb.Hello(session_id=id, last_sequence=last)))
        read = asyncio.ensure_future(self._read(stream, session))
        beat = asyncio.ensure_future(self._beat(session))
        write = asyncio.ensure_future(self._write(stream))
        stop = asyncio.ensure_future(self._stop.wait())
        try:
            await asyncio.wait({read, beat, stop}, return_when=asyncio.FIRST_COMPLETED)
            if not stop.done():
                return read.result() if read.done() else beat.result()
            # Ending it properly takes the bot offline at once. Just hanging up looks
            # like a dropped line, and the server would wait for it to come back.
            write.cancel()
            await asyncio.wait({write})
            with suppress(grpc.aio.AioRpcError, asyncio.InvalidStateError):
                await stream.done_writing()
                await asyncio.wait({read}, timeout=GOODBYE_MS / 1000)
            return None
        finally:
            self.open = False
            for task in (read, beat, write, stop):
                task.cancel()
            stream.cancel()
            await asyncio.gather(read, beat, write, stop, return_exceptions=True)

    async def _write(self, stream: Stream) -> None:
        with suppress(grpc.aio.AioRpcError, asyncio.InvalidStateError):
            while True:
                await stream.write(await self._outbox.get())
        # Reading tells what is wrong.

    async def _beat(self, session: core.Session) -> core.Ending:
        while True:
            await asyncio.sleep(Timing.heartbeat_ms / 1000)
            if not session.beat(core.now()):
                return core.SILENT
            self._outbox.put_nowait(pb.ClientFrame(heartbeat=pb.Heartbeat()))

    async def _read(self, stream: Stream, session: core.Session) -> core.Ending:
        try:
            async for frame in stream:
                if self._stop.is_set():
                    continue
                name = frame.WhichOneof("event")
                now = core.now()
                if name == "disconnected":
                    return core.told(frame.disconnected.reason, frame.disconnected.reconnect)
                if name == "ready":
                    again = session.ready(frame.ready.session_id, frame.sequence, now)
                    self.open = True
                    self._on._event(name, frame)
                    if again:
                        self._on._resumed(False)
                elif name == "resumed":
                    session.resumed(now)
                    self.open = True
                    self._on._resumed(True)
                # Some are sent again after resuming, though they had arrived.
                elif session.received(frame.sequence, now) and name and name != "heartbeat":
                    self._on._event(name, frame)
        except grpc.aio.AioRpcError as error:
            return self._rpc.turned_down(error)
        return core.CLOSED
