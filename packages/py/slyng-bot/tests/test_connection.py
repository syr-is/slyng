from __future__ import annotations

import asyncio
import logging
import time
import traceback
from typing import Any

import grpc
import pytest

from slyng import BotEnvironment, Client, PresenceOptions, SlyngError
from slyng._connection import Timing
from slyng._url import address_of

from .conftest import Connected
from .fake_server import ANN, TOKEN, FakeServer, Refusal, channel, message, until

Code = grpc.StatusCode


@pytest.mark.parametrize(
    ("url", "address"),
    [
        ("https://app.slyng.gg", ("app.slyng.gg:443", True)),
        ("https://slyng.test:8443/x", ("slyng.test:8443", True)),
        ("http://localhost:5179", ("localhost:5179", False)),
        ("http://[::1]:5179", ("[::1]:5179", False)),
        ("HTTP://LOCALHOST", ("localhost:80", False)),
    ],
)
def test_address(url: str, address: tuple[str, bool]) -> None:
    assert address_of(url, False) == address


@pytest.mark.parametrize(
    ("url", "code", "words"),
    [
        ("http://slyng.test", "insecure_url", "allow_insecure"),
        ("http://localhost.evil.test", "insecure_url", "unencrypted"),
        ("app.slyng.gg", "bad_url", "should look like"),
        ("", "bad_url", "should look like"),
        ("ws://localhost", "bad_url", "https"),
    ],
)
def test_wrong_address(url: str, code: str, words: str) -> None:
    with pytest.raises(SlyngError, match=words) as caught:
        address_of(url, False)
    assert caught.value.code == code


async def test_wrong_token(fake: FakeServer) -> None:
    client = Client(fake.url)
    with pytest.raises(SlyngError) as caught:
        await client.login("wrong-token")
    assert caught.value.code == "bad_token"
    everything = "".join(traceback.format_exception(caught.value, chain=True))
    assert "wrong-token" not in everything.replace('login("wrong-token")', "")
    assert caught.value.__context__ is None and caught.value.__cause__ is None
    for token in ("", "sec\nret", "sec\udc80ret"):
        with pytest.raises(SlyngError) as caught:
            await client.login(token)
        assert caught.value.code == "bad_token" and "sec" not in str(caught.value)


async def test_expects_another_environment(fake: FakeServer) -> None:
    client = Client(fake.url, expect="sandbox")
    with pytest.raises(SlyngError, match="the live bot") as caught:
        await client.login("slyng_live_x")
    assert caught.value.code == "wrong_environment"
    # An older token doesn't say, so the server has to.
    started: list[object] = []
    client.on("ready")(started.append)
    with pytest.raises(SlyngError) as caught:
        await client.login(TOKEN)
    assert caught.value.code == "wrong_environment"
    assert not started and client.user is None and client.environment is None


async def test_knows_its_sandbox(fake: FakeServer) -> None:
    told = {"kind": "sandbox", "sandbox_name": "Ana"}
    fake.on_hello = lambda _, stream: fake.ready(stream, environment=told)
    async with Client(fake.url, expect="sandbox") as client:
        await client.login(TOKEN)
        assert client.environment == BotEnvironment("sandbox", "Ana")


async def test_token_is_never_shown(connect: Connected, caplog: Any) -> None:
    fake, client = await connect()
    assert TOKEN not in repr(client)

    def answer(_: Any) -> dict[str, Any]:
        raise Refusal(Code.INTERNAL, f"Bad {TOKEN}")

    fake.on["GetUser"] = answer
    with pytest.raises(SlyngError, match=r"Bad \[token\]"):
        await client.users.fetch("did:syr:x")
    assert TOKEN not in caplog.text


async def test_revoked_token(connect: Connected) -> None:
    fake, client = await connect()
    failed = asyncio.create_task(client.wait_for("error", timeout=2))
    closed = asyncio.create_task(client.wait_closed())
    await asyncio.sleep(0)
    fake.send(disconnected={"reason": "This token was revoked", "reconnect": False})
    with pytest.raises(SlyngError, match="This token was revoked"):
        await closed
    assert getattr(await failed, "code", None) == "bad_token"
    await asyncio.sleep(0.1)
    assert len(fake.hellos) == 1
    assert not client.is_ready()


async def test_nobody_answers(fake: FakeServer) -> None:
    await fake.stop()
    with pytest.raises(SlyngError, match=r"^The server can't be reached: .*refused") as caught:
        await Client(fake.url).login(TOKEN)
    assert caught.value.code == "unavailable"


async def test_resumes(connect: Connected) -> None:
    fake, client = await connect()
    seen: list[str] = []
    client.on("message_create", lambda m: seen.append(m.content))
    fake.send(messageCreate=message(content="one"))
    await until(lambda: len(seen) == 1)

    def again(_: Any, stream: Any) -> None:
        stream.write(sequence=0, resumed={})
        stream.write(sequence=2, messageCreate=message(content="one"))
        stream.write(sequence=3, messageCreate=message(content="two"))

    fake.on_hello = again
    fake.streams[0].end()
    assert (await client.wait_for("resumed", timeout=2)).missed is False
    await until(lambda: len(seen) == 2)
    assert seen == ["one", "two"]
    assert (fake.hellos[1].session_id, fake.hellos[1].last_sequence) == ("session:1", 2)


async def test_starts_over(connect: Connected) -> None:
    fake, client = await connect(presence=PresenceOptions("dnd"))
    ready: list[Client] = []
    client.on("ready", ready.append)
    await until(lambda: len(fake.frames) == 1)
    fake.on_hello = lambda _, stream: fake.ready(stream, channels=[channel("channel:new")])
    fake.send(disconnected={"reason": "Restarting", "reconnect": True})
    assert (await client.wait_for("resumed", timeout=2)).missed is True
    assert ready == []
    assert list(client.channels.cache) == ["channel:new"]
    await until(lambda: len(fake.frames) == 2)
    assert fake.frames[1].presence.status == "dnd"


async def test_server_restarts(connect: Connected) -> None:
    fake, client = await connect()
    reconnecting = asyncio.create_task(client.wait_for("reconnecting", timeout=2))
    await asyncio.sleep(0)
    await fake.stop()
    await reconnecting
    resumed = asyncio.create_task(client.wait_for("resumed", timeout=10))
    again = await FakeServer().start(fake.port)
    await resumed
    assert len(again.hellos) == 1
    assert client.is_ready()
    await client.close()
    await again.stop()


async def test_heartbeats(connect: Connected, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(Timing, "heartbeat_ms", 20)
    monkeypatch.setattr(Timing, "silence_ms", 60)
    fake, client = await connect()
    await until(lambda: sum(f.HasField("heartbeat") for f in fake.frames) > 5)
    assert len(fake.hellos) == 1
    fake.streams[0].mute = True
    await client.wait_for("reconnecting", timeout=2)
    await until(lambda: len(fake.hellos) == 2)


async def test_waits_as_asked_before_connecting(connect: Connected) -> None:
    fake, client = await connect()
    delays: list[float] = []
    client.on("reconnecting", lambda info: delays.append(info.delay))
    usually = fake.on_hello

    def slow(_: Any, stream: Any) -> None:
        fake.on_hello = usually
        stream.end(Refusal(Code.RESOURCE_EXHAUSTED, "Slow down", retry_after_ms="120"))

    fake.on_hello = slow
    fake.streams[0].end()
    await client.wait_for("resumed", timeout=2)
    assert delays[1] == 0.12


async def test_close_and_login_again(connect: Connected) -> None:
    fake, client = await connect()
    loud: list[object] = []
    client.on("error", loud.append)
    client.on("reconnecting", loud.append)
    await client.close()
    await until(lambda: not fake.streams)
    assert fake.goodbyes == 1
    with pytest.raises(SlyngError) as caught:
        await client.users.fetch(ANN)
    assert caught.value.code == "not_ready"
    await client.login(TOKEN)
    assert client.is_ready()
    assert loud == []


async def test_cancelled_login(fake: FakeServer) -> None:
    fake.on_hello = lambda _, stream: None
    client = Client(fake.url)
    with pytest.raises(TimeoutError):
        await asyncio.wait_for(client.login(TOKEN), 0.1)
    await until(lambda: not fake.streams)


async def test_closed_while_waiting(connect: Connected) -> None:
    fake, client = await connect()
    waiting = asyncio.create_task(client.wait_for("typing_start"))
    await asyncio.sleep(0)

    def slow(_: Any) -> dict[str, Any]:
        raise Refusal(Code.RESOURCE_EXHAUSTED, "Slow down", retry_after_ms="60000")

    fake.on["SendMessage"] = slow
    sending = asyncio.create_task(client.channels.cache["channel:general"].send("x"))
    await until(lambda: fake.asked("SendMessage"))
    await asyncio.sleep(0.02)
    await client.close()
    for task in (sending, waiting):
        with pytest.raises(SlyngError) as caught:
            await task
        assert caught.value.code == "destroyed"


async def test_rate_limit(connect: Connected) -> None:
    fake, client = await connect()
    times: list[float] = []

    def answer(request: Any) -> dict[str, Any]:
        times.append(time.monotonic())
        if len(times) == 1:
            raise Refusal(Code.RESOURCE_EXHAUSTED, "Slow down", retry_after_ms="150")
        return message(content=request.body.content)

    fake.on["SendMessage"] = answer
    general = client.channels.cache["channel:general"]
    assert (await general.send("hello")).content == "hello"
    assert len(times) == 2 and times[1] - times[0] >= 0.145


async def test_repeats_only_reads(connect: Connected) -> None:
    fake, client = await connect()

    def away(_: Any) -> dict[str, Any]:
        raise Refusal(Code.UNAVAILABLE, "Restarting")

    def once(_: Any) -> dict[str, Any]:
        fake.on["GetMessage"] = lambda _: message(content="found")
        return away(_)

    fake.on["SendMessage"], fake.on["GetMessage"] = away, once
    general = client.channels.cache["channel:general"]
    with pytest.raises(SlyngError) as caught:
        await general.send("x")
    assert (caught.value.code, caught.value.call) == ("unavailable", "SendMessage")
    assert len(fake.asked("SendMessage")) == 1
    assert (await general.messages.fetch("message:x")).content == "found"
    assert len(fake.asked("GetMessage")) == 2


async def test_says_what_the_server_said(connect: Connected) -> None:
    fake, client = await connect()

    def no(_: Any) -> dict[str, Any]:
        raise Refusal(Code.PERMISSION_DENIED, "You need it", missing_permission="MANAGE_MESSAGES")

    fake.on["DeleteMessage"] = no
    with pytest.raises(SlyngError, match="You need it") as caught:
        await client.channels.cache["channel:general"].messages.delete("message:1")
    assert (caught.value.code, caught.value.missing) == ("forbidden", "MANAGE_MESSAGES")


async def test_listeners(connect: Connected, caplog: Any) -> None:
    fake, client = await connect()

    async def breaks(_: object) -> None:
        raise ValueError("Mine")

    def breaks_at_once(_: object) -> None:
        raise ValueError("Mine too")

    client.on("typing_start", breaks)
    client.on("typing_start", breaks_at_once)
    typing = {"channelId": "channel:general", "userId": ANN}
    with caplog.at_level(logging.ERROR, "slyng"):
        fake.send(typingStart=typing)
        await until(lambda: "Mine too" in caplog.text and "ValueError: Mine\n" in caplog.text)
    errors: list[str] = []
    client.on("error", lambda error: errors.append(str(error)))
    fake.send(typingStart=typing)
    await until(lambda: len(errors) == 2)
    client.off("typing_start", breaks)
    client.off("typing_start", breaks_at_once)
    fake.send(typingStart=typing)
    await client.wait_for("typing_start", check=lambda typing: typing.user.id == ANN)
    assert len(errors) == 2
    with pytest.raises(ValueError, match="no event called 'mesage'"):
        client.on("mesage", breaks)  # type: ignore[call-overload]


async def test_start(fake: FakeServer) -> None:
    client = Client(fake.url)

    @client.on("ready")
    async def ready(client: Client) -> None:
        await client.close()

    await client.start(TOKEN)
    assert fake.goodbyes == 1
