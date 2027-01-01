"""Serves the real service, over the network, with made-up answers."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

import grpc
from google.protobuf.json_format import ParseDict
from google.protobuf.message import Message

from slyng._proto import bot_pb2 as pb

TOKEN = "slyng_bot_secret"
ME = "did:syr:bot"
ANN = "did:syr:ann"
SERVICE = pb.DESCRIPTOR.services_by_name["Bot"]


class Refusal(Exception):
    def __init__(self, code: grpc.StatusCode, message: str = "No", **metadata: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.metadata = tuple((name.replace("_", "-"), value) for name, value in metadata.items())


@dataclass
class Call:
    method: str
    request: Any
    action: bytes | None


def message(**more: Any) -> dict[str, Any]:
    message.made += 1  # type: ignore[attr-defined]
    return {
        "id": f"message:{message.made}",  # type: ignore[attr-defined]
        "channelId": "channel:general",
        "senderId": ANN,
        "type": "text",
        "content": "hi",
        "createdAt": datetime.now(timezone.utc).isoformat(),
        **more,
    }


message.made = 0  # type: ignore[attr-defined]


def user(id: str) -> dict[str, Any]:
    return {"id": id, "username": id.split(":")[-1], "bot": id == ME}


def channel(id: str, **more: Any) -> dict[str, Any]:
    return {
        "id": id,
        "type": "text",
        "name": id.split(":")[-1],
        "serverId": "server:1",
        "createdAt": "2026-01-01T00:00:00.000Z",
        **more,
    }


def server(id: str = "server:1") -> dict[str, Any]:
    at = "2026-01-01T00:00:00.000Z"
    return {"id": id, "name": "Home", "ownerId": ANN, "memberCount": 2, "createdAt": at}


READY: dict[str, Any] = {
    "sessionId": "session:1",
    "user": user(ME),
    "servers": [server()],
    "channels": [
        channel("channel:general"),
        channel("channel:talk", type="voice"),
        {**channel("channel:dm", type="direct", otherUserId=ANN), "serverId": None},
    ],
}


class Stream:
    """One connection. Ends when told to."""

    def __init__(self) -> None:
        self.out: asyncio.Queue[pb.ServerFrame | Refusal | None] = asyncio.Queue()
        self.mute = False

    def write(self, **frame: Any) -> None:
        if not self.mute:
            self.out.put_nowait(ParseDict(frame, pb.ServerFrame()))

    def end(self, refusal: Refusal | None = None) -> None:
        self.out.put_nowait(refusal)


class FakeServer:
    def __init__(self) -> None:
        self.calls: list[Call] = []
        self.frames: list[pb.ClientFrame] = []
        self.hellos: list[pb.Hello] = []
        self.streams: list[Stream] = []
        self.goodbyes = 0
        self.on: dict[str, Callable[[Any], dict[str, Any]]] = {
            "GetUser": lambda request: user(request.user_id)
        }
        self.on_hello: Callable[[pb.Hello, Stream], None] = lambda _, stream: self.ready(stream)
        self.sequence = 0
        self.port = 0

    async def start(self, port: int = 0) -> FakeServer:
        handlers: dict[str, Any] = {
            "Connect": grpc.stream_stream_rpc_method_handler(
                self._connect, pb.ClientFrame.FromString, pb.ServerFrame.SerializeToString
            )
        }
        for method in SERVICE.methods:
            if method.name != "Connect":
                takes = getattr(pb, method.input_type.name)
                gives = getattr(pb, method.output_type.name)
                handlers[method.name] = grpc.unary_unary_rpc_method_handler(
                    self._unary(method.name, gives), takes.FromString, gives.SerializeToString
                )
        self._server = grpc.aio.server()
        self._server.add_generic_rpc_handlers(
            (grpc.method_handlers_generic_handler(SERVICE.full_name, handlers),)
        )
        self.port = self._server.add_insecure_port(f"127.0.0.1:{port}")
        await self._server.start()
        return self

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    async def _check(self, context: Any) -> dict[str, Any]:
        said = dict(context.invocation_metadata())
        if said.get("authorization") != f"Bot {TOKEN}":
            await context.abort(grpc.StatusCode.UNAUTHENTICATED, "No")
        return said

    def _unary(self, method: str, gives: type[Message]) -> Callable[[Any, Any], Awaitable[Any]]:
        async def handle(request: Any, context: Any) -> Any:
            said = await self._check(context)
            self.calls.append(Call(method, request, said.get("slyng-action-bin")))
            answer = self.on.get(method)
            try:
                if not answer:
                    raise Refusal(grpc.StatusCode.UNIMPLEMENTED, f"{method} is not in this test")
                return ParseDict(answer(request), gives())
            except Refusal as refusal:
                await context.abort(refusal.code, refusal.message, refusal.metadata)

        return handle

    async def _connect(self, requests: Any, context: Any) -> Any:
        await self._check(context)
        stream = Stream()
        self.streams.append(stream)

        async def listen() -> None:
            async for frame in requests:
                if frame.HasField("hello"):
                    self.hellos.append(frame.hello)
                    self.on_hello(frame.hello, stream)
                    continue
                self.frames.append(frame)
                if frame.HasField("heartbeat"):
                    stream.write(heartbeat={})
            self.goodbyes += 1
            stream.end()

        listening = asyncio.create_task(listen())
        try:
            while True:
                frame = await stream.out.get()
                if isinstance(frame, Refusal):
                    await context.abort(frame.code, frame.message, frame.metadata)
                if frame is None:
                    return
                yield frame
        finally:
            self.streams.remove(stream)
            listening.cancel()

    def ready(self, stream: Stream, **more: Any) -> None:
        self.sequence += 1
        stream.write(sequence=self.sequence, ready={**READY, **more})

    def send(self, **event: Any) -> None:
        """Something happens."""
        self.sequence += 1
        self.streams[-1].write(sequence=self.sequence, **event)

    def asked(self, method: str) -> list[Any]:
        """What was asked of one method, in order."""
        return [call.request for call in self.calls if call.method == method]

    async def stop(self) -> None:
        await self._server.stop(None)


async def until(ok: Callable[[], object]) -> None:
    for _ in range(400):
        if ok():
            return
        await asyncio.sleep(0.005)
    raise AssertionError("It never happened")
