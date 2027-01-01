from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from typing import Final, TypeVar

import grpc
from google.protobuf.message import Message

from . import _core as core
from ._methods import Methods, Sign
from ._proto import bot_pb2 as pb
from ._tables import DEADLINE_MS, MAX_MESSAGE_BYTES
from ._url import address_of
from .errors import SlyngError, from_failure

Answer = TypeVar("Answer", bound=Message)
Stream = grpc.aio.StreamStreamCall[pb.ClientFrame, pb.ServerFrame]
SignOwn = Callable[[str, Message, bytes], Awaitable[bytes | None]]

_SERVICE: Final = "/slyng.bot.v1.Bot/"
_ACTION: Final = "slyng-action-bin"


async def _unsigned(_call: str, _request: bytes) -> None:
    return None


def _text(value: str | bytes) -> str:
    return value if isinstance(value, str) else value.decode("utf-8", "replace")


def refusal_of(error: grpc.aio.AioRpcError) -> core.Refusal:
    """An error of gRPC, without what it knows about the request."""
    status = error.code().value
    said = {name: _text(value) for name, value in error.trailing_metadata() or ()}
    return core.Refusal(status[0], error.details() or "", said)


class Rpc(Methods):
    """Calls the bot API, and tries again where that is safe."""

    def __init__(self, url: str, token: str, allow_insecure: bool = False) -> None:
        address, secure = address_of(url, allow_insecure)
        options = [
            ("grpc.max_receive_message_length", MAX_MESSAGE_BYTES),
            ("grpc.max_reconnect_backoff_ms", 10_000),
        ]
        self._channel = (
            grpc.aio.secure_channel(address, grpc.ssl_channel_credentials(), options)
            if secure
            else grpc.aio.insecure_channel(address, options)
        )
        self._token = token
        self._closed = asyncio.Event()
        self.sign_own: SignOwn | None = None
        """Signs what the bot does as itself, once it has a key."""

    def _metadata(self) -> list[tuple[str, str | bytes]]:
        return [("authorization", f"Bot {self._token}")]

    async def call(
        self, name: str, request: Message, answer: type[Answer], sign: Sign | None = None
    ) -> Answer:
        """Waits while the server is away, which is safe as nothing was sent yet.

        After that only reads are tried again: a message may have gone through.
        """
        # Once, so that a signature is about exactly what is sent.
        body = request.SerializeToString()
        as_itself = sign is None

        async def own(call: str, body: bytes) -> bytes | None:
            return await self.sign_own(call, request, body) if self.sign_own else None

        sign = sign or own
        attempt = 1
        while True:
            if self._closed.is_set():
                raise SlyngError("destroyed", "The client was closed")
            action = await sign(name, body)
            result = await self._once(name, body, answer, action)
            if not isinstance(result, core.Refusal):
                return result
            then = core.after_failure(name, result, self._token, attempt, as_itself)
            if isinstance(then, core.Failure):
                raise from_failure(then, name)
            if then == "unsigned":
                # As itself. What is done for a person is never sent without a signature.
                sign, as_itself = _unsigned, False
            else:
                await self._pause(then / 1000)
            attempt += 1

    async def _once(
        self, name: str, body: bytes, answer: type[Answer], action: bytes | None
    ) -> Answer | core.Refusal:
        ask: grpc.aio.UnaryUnaryMultiCallable[bytes, Answer] = self._channel.unary_unary(
            _SERVICE + name, response_deserializer=answer.FromString
        )
        metadata = self._metadata()
        if action is not None:
            metadata.append((_ACTION, action))
        try:
            return await ask(
                body, timeout=DEADLINE_MS / 1000, metadata=metadata, wait_for_ready=True
            )
        except grpc.aio.AioRpcError as error:
            return refusal_of(error)
        except (asyncio.CancelledError, grpc.aio.UsageError):
            task = asyncio.current_task()
            if not self._closed.is_set() or (task and task.cancelling()):
                raise
        raise SlyngError("destroyed", "The client was closed")

    async def _pause(self, seconds: float) -> None:
        try:
            await asyncio.wait_for(self._closed.wait(), seconds)
        except TimeoutError:
            pass

    def connect(self) -> Stream:
        open_stream: grpc.aio.StreamStreamMultiCallable[pb.ClientFrame, pb.ServerFrame] = (
            self._channel.stream_stream(
                _SERVICE + "Connect",
                request_serializer=pb.ClientFrame.SerializeToString,
                response_deserializer=pb.ServerFrame.FromString,
            )
        )
        return open_stream(metadata=self._metadata())

    def turned_down(self, error: grpc.aio.AioRpcError) -> core.Ending:
        """An error of the live connection, for the core."""
        return core.turned_down(refusal_of(error), self._token)

    async def close(self) -> None:
        self._closed.set()
        await self._channel.close()
