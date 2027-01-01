from __future__ import annotations

import asyncio
import dataclasses
import json
from typing import Any

import grpc
import pytest

from slyng import (
    AbilityRequest,
    BotGrant,
    ChannelRef,
    GrantError,
    MessageRef,
    SlyngError,
    _core,
    new_bot_key,
)
from slyng._connection import Timing

from .conftest import Connected
from .fake_server import ME, FakeServer, Refusal, message

SITE = "https://chat.example"
INES = "did:syr:z6MkInes"
OWN = "sha256-" + "o" * 43


def site(fake: FakeServer) -> dict[str, Any]:
    """Keeps the key it is given, as the site does."""
    kept: dict[str, Any] = {}

    def register(request: Any) -> dict[str, Any]:
        kept["key"] = json.loads(request.proof)["key"]
        return known(request)

    def known(_: Any) -> dict[str, Any]:
        return {**kept, "site": SITE, **({"grantId": OWN} if "key" in kept else {})}

    fake.on["GetKey"] = known
    fake.on["StartKey"] = lambda _: {"challenge": "c" * 24, "site": SITE}
    fake.on["RegisterKey"] = register
    fake.on["GetGrantAnswer"] = lambda _: {}
    fake.on["RequestGrant"] = lambda _: {"id": "sha256-r", "url": f"{SITE}/permissions/r"}
    return kept


def grant() -> BotGrant:
    return BotGrant("sha256-" + "g" * 43, INES, SITE, new_bot_key(), ["messages.send"], None, None)


def signed(fake: FakeServer, method: str) -> Any:
    action = [call.action for call in fake.calls if call.method == method][-1]
    return action and json.loads(action)["action"]


async def test_registers_its_key_once(connect: Connected) -> None:
    key = new_bot_key()
    fake, client = await connect(key=key)
    site(fake)
    await client.request_grant(INES)
    await client.request_grant(INES)
    [proof] = fake.asked("RegisterKey")
    assert json.loads(proof.proof)["key"] == _core.public_key(key)
    everything = "".join(f"{call.request}{call.action!r}" for call in fake.calls)
    assert key.removeprefix("slyng_key_") not in everything
    assert key not in repr(client) + repr(vars(client).get("_own"))


async def test_signs_again_after_a_hiccup(
    connect: Connected, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(Timing, "key_again_ms", 20)
    fake, client = await connect(key=new_bot_key())
    site(fake)
    fake.on["SendMessage"] = lambda _: message()
    known = fake.on["GetKey"]

    def broken(_: Any) -> Any:
        raise Refusal(grpc.StatusCode.INTERNAL, "Restarting")

    fake.on["GetKey"] = broken
    general = client.channels.cache["channel:general"]
    await general.send("one")
    assert signed(fake, "SendMessage") is None
    fake.on["GetKey"] = known
    await asyncio.sleep(0.1)
    await general.send("two")
    assert signed(fake, "SendMessage")


async def test_asks_and_gets_a_grant(connect: Connected) -> None:
    fake, client = await connect(key=new_bot_key())
    site(fake)
    abilities = [AbilityRequest("messages.send", "To post your scores", required=True)]
    request = await client.request_grant(INES, abilities=abilities, days=30, state="abc")
    sent = json.loads(fake.asked("RequestGrant")[0].request)
    assert (sent["identity"], sent["person"], sent["state"]) == ("site", INES, "abc")
    assert sent["abilities"][0]["required"] is True
    assert request.button().style == "link"

    given = {
        "type": "syr.grant/0.1",
        "did": INES,
        "host": SITE,
        "sites": [SITE],
        "abilities": ["messages.send"],
        "expires_at": None,
    }
    # Also if the news comes before anyone waits for it.
    fake.send(grantUpdate={"state": "granted", "request": request.id, "grant": json.dumps(given)})
    answer = (await request.answer()).grant
    assert answer and (answer.did, answer.site, answer.servers) == (INES, SITE, None)
    assert _core.public_key(answer.key) == sent["key"]
    assert answer.key not in repr(answer)
    assert BotGrant(**json.loads(json.dumps(dataclasses.asdict(answer)))) == answer


async def test_who_someone_is(connect: Connected) -> None:
    fake, client = await connect(key=new_bot_key())
    site(fake)
    request = await client.request_grant(INES)
    statement = json.dumps({"identity": "private", "person": "pid_1"})
    waiting = asyncio.create_task(request.answer())
    await asyncio.sleep(0)
    fake.send(grantUpdate={"state": "granted", "request": request.id, "statement": statement})
    person = (await waiting).person
    assert person and (person.identity, person.id, person.server) == ("private", "pid_1", None)


async def test_refused_and_ended(connect: Connected) -> None:
    fake, client = await connect(key=new_bot_key())
    site(fake)
    request = await client.request_grant(INES)
    answer = asyncio.create_task(request.answer())
    await asyncio.sleep(0)
    news = {"state": "refused", "request": request.id, "code": "request_refused"}
    fake.send(grantUpdate=news)
    with pytest.raises(GrantError) as caught:
        await answer
    assert caught.value.grant_code == "request_refused"
    other = await client.request_grant(INES)
    waiting = asyncio.create_task(other.answer())
    await asyncio.sleep(0.02)
    await client.close()
    with pytest.raises(SlyngError) as closed:
        await waiting
    assert closed.value.code == "destroyed"


async def test_acts_for_someone(connect: Connected) -> None:
    fake, client = await connect()
    fake.on["SendMessage"] = lambda r: message(channelId=r.channel_id, viaBot=ME)
    fake.on["EditMessage"] = lambda r: message(channelId=r.channel_id)
    fake.on["UpdateThread"] = lambda _: {
        "id": "channel:t",
        "activeUntil": "2027-01-01T00:00:00Z",
    }
    given = grant()
    ines = client.as_(given)
    assert (await ines.channels.send("channel:general", "Ada won")).via_bot == ME
    action = signed(fake, "SendMessage")
    assert (action["did"], action["grant"], action["action"]) == (INES, given.id, "messages.send")
    assert action["target"] == {"server": "server:1", "channel": "channel:general"}
    assert action["key"] == _core.public_key(given.key)
    await ines.channels.send("channel:dm", "hi")
    assert signed(fake, "SendMessage")["action"] == "dms.send"
    thread = ChannelRef("channel:t", "server:1")
    assert (await ines.channels.edit_thread(thread, archived=True)).id == "channel:t"
    assert signed(fake, "UpdateThread")["target"]["server"] == "server:1"
    await ines.channels.edit(MessageRef("message:1", "channel:general", "sha256-a"), "new")
    assert signed(fake, "EditMessage")["target"]["message"] == "message:1"

    def ended(_: Any) -> dict[str, Any]:
        raise Refusal(grpc.StatusCode.PERMISSION_DENIED, "Ended", slyng_error="grant_revoked")

    fake.on["KickMember"] = ended
    with pytest.raises(GrantError) as caught:
        await ines.servers.kick("server:1", "did:syr:x")
    assert (caught.value.grant_code, caught.value.code) == ("grant_revoked", "forbidden")
    assert caught.value.call == "KickMember"


async def test_signs_as_itself(connect: Connected) -> None:
    fake, client = await connect(key=new_bot_key())
    kept = site(fake)
    fake.on["SendMessage"] = lambda r: message(channelId=r.channel_id, senderId=ME)
    general = client.channels.cache["channel:general"]
    await general.send("hi")
    assert (signed(fake, "SendMessage")["did"], signed(fake, "SendMessage")["grant"]) == (ME, OWN)

    # Its creator replaced the key.
    kept["key"] = "z6MkOther"
    ended = asyncio.create_task(client.wait_for("grant_ended", timeout=2))
    await asyncio.sleep(0)
    fake.send(grantUpdate={"state": "ended", "grantId": OWN, "code": "grant_revoked"})
    assert (await ended).code == "grant_revoked"
    await general.send("hi")
    assert signed(fake, "SendMessage") is None
    with pytest.raises(SlyngError) as caught:
        await client.request_grant(INES)
    assert caught.value.code == "bad_key"


async def test_without_its_signature_if_that_does_not_fit(connect: Connected) -> None:
    fake, client = await connect(key=new_bot_key())
    site(fake)

    def picky(_: Any) -> dict[str, Any]:
        if fake.calls[-1].action:
            raise Refusal(grpc.StatusCode.PERMISSION_DENIED, slyng_error="action_invalid")
        return message()

    fake.on["SendMessage"] = picky
    await client.channels.cache["channel:general"].send("hi")
    assert len(fake.asked("SendMessage")) == 2
    with pytest.raises(GrantError):
        await client.as_(grant()).channels.send("channel:general", "hi")
    assert len(fake.asked("SendMessage")) == 3


async def test_needs_a_key(connect: Connected) -> None:
    _, client = await connect()
    with pytest.raises(SlyngError, match="new_bot_key") as caught:
        await client.request_grant(INES)
    assert caught.value.code == "no_key"
    with pytest.raises(SlyngError, match=r"from new_bot_key\(\)"):
        client.as_(dataclasses.replace(grant(), key="nonsense"))
