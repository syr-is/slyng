"""Gathering messages or clicks for a while."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from typing import TYPE_CHECKING, Any, Generic, Literal, TypeVar

if TYPE_CHECKING:
    from .client import Client

T = TypeVar("T")

_END = object()


class Collector(Generic[T]):
    """Gathers from the moment it is made. Go through it with ``async for``::

    async for click in message.collect_clicks(timeout=60):
        await click.reply("Noted", ephemeral=True)
    """

    def __init__(
        self,
        client: Client,
        event: Literal["message_create", "interaction_create"],
        pick: Callable[[Any], T | None],
        *,
        channel_id: str,
        message_id: str | None = None,
        check: Callable[[T], bool] | None = None,
        timeout: float | None = None,
        idle: float | None = None,
        limit: int | None = None,
    ) -> None:
        self.collected: list[T] = []
        self.end_reason: str | None = None
        """Why it ended: ``time``, ``idle``, ``limit``, ``deleted``, ``closed``, or what you
        gave ``stop()``. None while it goes on."""
        self._pick = pick
        self._check = check
        self._limit = limit
        self._idle = idle
        self._queue: asyncio.Queue[Any] = asyncio.Queue()
        self._loop = asyncio.get_running_loop()
        self._idle_timer: asyncio.TimerHandle | None = None

        def channel_gone(channel: Any) -> None:
            if channel.id == channel_id:
                self.stop("deleted")

        def message_gone(deleted: Any) -> None:
            if deleted.id == message_id:
                self.stop("deleted")

        self._undo = [
            client._listen(event, self._take),
            client._listen("channel_delete", channel_gone),
            client._listen("message_delete", message_gone),
            client._on_close(lambda: self.stop("closed")),
        ]
        if timeout is not None:
            self._undo.append(self._loop.call_later(timeout, self.stop, "time").cancel)
        self._restart_idle()

    def stop(self, reason: str = "stopped") -> None:
        if self.end_reason is not None:
            return
        self.end_reason = reason
        if self._idle_timer:
            self._idle_timer.cancel()
        for undo in self._undo:
            undo()
        self._queue.put_nowait(_END)

    async def wait(self) -> list[T]:
        """Everything, once it has ended."""
        async for _ in self:
            pass
        return self.collected

    async def first(self) -> T | None:
        """The first one, or None when it ended without any."""
        try:
            async for one in self:
                return one
            return None
        finally:
            self.stop()

    def __aiter__(self) -> Collector[T]:
        return self

    async def __anext__(self) -> T:
        item = await self._queue.get()
        if item is _END:
            # For whoever else goes through it.
            self._queue.put_nowait(_END)
            raise StopAsyncIteration
        one: T = item
        return one

    def _take(self, item: Any) -> None:
        if self.end_reason is not None:
            return
        one = self._pick(item)
        if one is None or (self._check and not self._check(one)):
            return
        self.collected.append(one)
        self._queue.put_nowait(one)
        self._restart_idle()
        if self._limit is not None and len(self.collected) >= self._limit:
            self.stop("limit")

    def _restart_idle(self) -> None:
        if self._idle is None:
            return
        if self._idle_timer:
            self._idle_timer.cancel()
        self._idle_timer = self._loop.call_later(self._idle, self.stop, "idle")
