from __future__ import annotations

from collections.abc import AsyncIterator, Awaitable, Callable
from typing import Any

import pytest

from slyng import Client
from slyng._connection import Timing

from .fake_server import TOKEN, FakeServer

Connected = Callable[..., Awaitable[tuple[FakeServer, Client]]]


@pytest.fixture(autouse=True)
def quick(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(Timing, "backoff_ms", 20)
    monkeypatch.setattr(Timing, "max_backoff_ms", 50)


@pytest.fixture
async def fake() -> AsyncIterator[FakeServer]:
    server = await FakeServer().start()
    yield server
    await server.stop()


@pytest.fixture
async def connect(fake: FakeServer) -> AsyncIterator[Connected]:
    clients: list[Client] = []

    async def connected(**options: Any) -> tuple[FakeServer, Client]:
        client = Client(fake.url, **options)
        clients.append(client)
        await client.login(TOKEN)
        return fake, client

    yield connected
    for client in clients:
        await client.close()
