"""What bots do, from events to answers."""

from __future__ import annotations

import asyncio
import io
from collections.abc import AsyncIterator
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import grpc
import pytest

from slyng import (
    Button,
    Choice,
    Client,
    Command,
    CommandInteraction,
    ComponentInteraction,
    Embed,
    File,
    Form,
    FormField,
    FormInteraction,
    Menu,
    MenuOption,
    Message,
    Option,
    Permissions,
    SlyngError,
    VoiceChannel,
)

from .conftest import Connected
from .fake_server import ANN, ME, FakeServer, Refusal, channel, message, server, until


def interaction(type: str, **more: Any) -> dict[str, Any]:
    return {
        "id": "interaction:1",
        "type": type,
        "channelId": "channel:general",
        "serverId": "server:1",
        "userId": ANN,
        "createdAt": "2027-01-01T00:00:00.000Z",
        **more,
    }


async def got(client: Client, fake: FakeServer, type: str, **more: Any) -> Any:
    waiting = asyncio.create_task(client.wait_for("interaction_create", timeout=2))
    await asyncio.sleep(0)
    fake.send(interactionCreate=interaction(type, **more))
    return await waiting


async def test_fills_the_caches(connect: Connected) -> None:
    _, client = await connect()
    assert client.user and client.user.id == ME and client.user.bot
    general = client.channels.cache["channel:general"]
    home = client.servers.cache["server:1"]
    assert general.server is home
    assert list(home.channels.cache) == ["channel:general", "channel:talk"]
    direct = client.channels.cache["channel:dm"]
    assert direct.is_direct() and direct.recipient and direct.recipient.id == ANN


async def test_order_while_looking_someone_up(connect: Connected) -> None:
    fake, client = await connect()
    seen: list[tuple[str, str]] = []
    client.on("message_create", lambda m: seen.append((m.content, m.author.name)))
    client.on("message_delete", lambda d: seen.append(("gone", d.id)))
    first = message(content="1")
    fake.send(messageCreate=first)
    fake.send(messageCreate=message(content="2"))
    fake.send(messageDelete={"channelId": "channel:general", "messageId": first["id"]})
    await until(lambda: len(seen) == 3)
    assert seen == [("1", "ann"), ("2", "ann"), ("gone", first["id"])]
    assert len(fake.asked("GetUser")) == 1


async def test_author_cannot_be_found(connect: Connected) -> None:
    fake, client = await connect()

    def no(_: Any) -> dict[str, Any]:
        raise Refusal(grpc.StatusCode.NOT_FOUND)

    fake.on["GetUser"] = no
    seen: list[Message] = []
    client.on("message_create", seen.append)
    fake.send(messageCreate=message())
    fake.send(messageCreate=message())
    await until(lambda: len(seen) == 2)
    assert seen[0].author.partial and len(fake.asked("GetUser")) == 1


async def test_new_direct_conversation(connect: Connected) -> None:
    fake, client = await connect()
    direct = {**channel("channel:x", type="direct", otherUserId=ANN), "serverId": None}
    fake.on["ListDirectMessages"] = lambda _: {"items": [direct]}
    waiting = asyncio.create_task(client.wait_for("message_create", timeout=2))
    await asyncio.sleep(0)
    fake.send(messageCreate=message(channelId="channel:x"))
    assert (await waiting).channel.is_direct()


async def test_remembers_only_the_latest(connect: Connected) -> None:
    fake, client = await connect()
    for i in range(205):
        fake.send(messageCreate=message(id=f"m:{i}"))
    cache = client.channels.cache["channel:general"].messages.cache
    await until(lambda: "m:204" in cache)
    assert len(cache) == 200 and "m:4" not in cache


async def test_new_server(connect: Connected) -> None:
    fake, client = await connect()
    fake.on["ListChannels"] = lambda _: {"items": [channel("channel:b", serverId="server:2")]}
    waiting = asyncio.create_task(client.wait_for("server_create", timeout=2))
    await asyncio.sleep(0)
    fake.send(serverCreate=server("server:2"))
    assert list((await waiting).channels.cache) == ["channel:b"]


async def test_someone_moves_or_changes(connect: Connected) -> None:
    fake, client = await connect()
    await client.users.fetch(ANN)
    changed = asyncio.create_task(client.wait_for("user_update", timeout=2))
    await asyncio.sleep(0)
    fake.on["GetUser"] = lambda r: {"id": r.user_id, "username": "anna"}
    fake.send(userUpdate={"userId": ANN})
    before, after = await changed
    assert (before.name, after.name) == ("ann", "anna")
    moved = asyncio.create_task(client.wait_for("user_id_change", timeout=2))
    await asyncio.sleep(0)
    fake.send(userIdChange={"from": ANN, "to": "did:syr:new"})
    change = await moved
    assert (change.old_id, change.user.name) == (ANN, "anna")
    assert ANN not in client.users.cache


async def test_every_call_a_bot_is_in(connect: Connected) -> None:
    fake, client = await connect()

    async def say(action: str, channel_id: str | None = None) -> tuple[Any, Any]:
        heard = asyncio.create_task(client.wait_for("voice_state_update", timeout=2))
        await asyncio.sleep(0)
        state = {"userId": ANN, "channelId": channel_id, "serverId": "server:1"}
        fake.send(voiceStateUpdate={"action": action, "state": state})
        return await heard

    def channels() -> list[str | None]:
        return [state.channel_id for state in client.voice_states_of(ANN)]

    talk = client.channels.cache["channel:talk"]
    assert isinstance(talk, VoiceChannel)
    await say("join", talk.id)
    assert (await say("join", "channel:other"))[0] is None
    assert channels() == [talk.id, "channel:other"]
    assert client.voice_states[ANN].channel_id == "channel:other"
    assert list(talk.voice_states) == [ANN]
    was, now = await say("leave", "channel:other")
    assert (was.channel_id, now.channel_id) == ("channel:other", None)
    assert client.voice_states[ANN].channel_id == talk.id
    await say("join", "channel:other")
    # A site from before 1.4 doesn't say which.
    await say("leave")
    assert channels() == [] and not client.voice_states


async def test_one_odd_event_changes_nothing(connect: Connected) -> None:
    fake, client = await connect()
    errors: list[Exception] = []
    client.on("error", errors.append)
    fake.send(messageCreate=message(createdAt="soon"))
    await until(lambda: errors)
    odd = message(embeds=[{"title": "x", "timestamp": "soon"}])
    waiting = asyncio.create_task(client.wait_for("message_create", timeout=2))
    await asyncio.sleep(0)
    fake.send(messageCreate=odd)
    assert (await waiting).embeds[0].timestamp is None


async def test_messages(connect: Connected) -> None:
    fake, client = await connect()
    fake.on["SendMessage"] = lambda r: message(
        content=r.body.content, senderId=ME, channelId=r.channel_id
    )
    fake.on["EditMessage"] = lambda r: message(id=r.message_id, content=r.content, senderId=ME)
    for name in ("DeleteMessage", "AddReaction", "PinMessage"):
        fake.on[name] = lambda _: {}
    fake.on["CreateThread"] = lambda r: {
        "id": "channel:t",
        "parentId": r.channel_id,
        "name": r.name,
        "activeUntil": "2099-01-01T00:00:00.000Z",
    }
    general = client.channels.cache["channel:general"]
    first = await general.send("hi", embeds=[Embed("Title", color=0xFF).add_field("a", "b")])
    asked = fake.asked("SendMessage")[0]
    assert asked.body.embeds[0].color == "#0000ff" and not asked.body.clear_embeds
    reply = await first.reply("hello", components=[[Button("Yes", "yes"), Button("x", url="u")]])
    asked = fake.asked("SendMessage")[1]
    assert list(asked.body.reply_to) == [first.id]
    assert [one.style for one in asked.body.components[0].components] == ["", "link"]
    await reply.edit("bye", components=[])
    edit = fake.asked("EditMessage")[0]
    assert edit.clear_components and not edit.clear_embeds and reply.content == "bye"
    await reply.edit(embeds=[Embed("Only this")])
    assert not fake.asked("EditMessage")[1].HasField("content")
    await reply.react("👍")
    await reply.pin()
    thread = await reply.start_thread("Talk")
    assert reply.thread is thread and thread.server_id == "server:1" and not thread.archived
    await reply.delete()
    with pytest.raises(ValueError, match="any other a custom_id"):
        await general.send(components=[[Button("Nothing")]])
    general.show_typing()
    general.show_typing()
    await until(lambda: fake.frames)
    assert len(fake.frames) == 1


async def test_purge(connect: Connected) -> None:
    fake, client = await connect()
    fake.on["ListMessages"] = lambda _: {
        "items": [message(content=content) for content in ("keep", "drop", "drop")]
    }
    fake.on["DeleteMessage"] = lambda _: {}
    general = client.channels.cache["channel:general"]
    assert await general.purge(3, lambda m: m.content == "drop") == 2


async def test_members(connect: Connected) -> None:
    fake, client = await connect()
    fake.on["ListMembers"] = lambda r: {"items": [{"userId": ANN}] if r.query == ANN else []}
    for name in ("TimeoutMember", "RemoveTimeout", "BanMember", "AddMemberRole"):
        fake.on[name] = lambda _: {}
    fake.on["GetMyPermissions"] = lambda _: {"permissions": str(1 << 30)}
    home = client.servers.cache["server:1"]
    member = await home.members.fetch(ANN)
    await member.timeout(timedelta(minutes=10), "Spam")
    await member.timeout(None)
    await member.ban("Spam", delete_message_seconds=60)
    await member.add_roles("role:1", "role:2")
    asked = fake.asked("TimeoutMember")[0]
    assert (asked.server_id, asked.seconds, asked.reason) == ("server:1", 600, "Spam")
    assert fake.asked("BanMember")[0].delete_seconds == 60
    assert [r.role_id for r in fake.asked("AddMemberRole")] == ["role:1", "role:2"]
    assert (await home.fetch_my_permissions()).allows(Permissions.BAN_MEMBERS)
    with pytest.raises(SlyngError, match="is not in this server"):
        await home.members.fetch("did:syr:x")


async def test_search(connect: Connected) -> None:
    fake, client = await connect()
    fake.on["SearchMessages"] = lambda _: {"items": [message()], "next": "more"}
    since = datetime(2027, 1, 1, tzinfo=timezone.utc)
    page = await client.servers.cache["server:1"].search_messages(
        "x", from_users=[ANN], since=since
    )
    assert len(page) == 1 and page.next == "more"
    asked = fake.asked("SearchMessages")[0]
    assert asked.since == "2027-01-01T00:00:00.000Z" and not asked.HasField("pinned")


async def test_command(connect: Connected) -> None:
    fake, client = await connect()
    fake.on["SetCommands"] = lambda r: {"items": [{"id": "c:1", "name": r.commands[0].name}]}
    fake.on["RespondToInteraction"] = lambda _: {"message": message(ephemeral=True)}
    fake.on["EditInteractionMessage"] = lambda _: message(content="changed", ephemeral=True)
    fake.on["SendFollowUp"] = lambda _: message()
    sides = Option("sides", "How many", "integer", min=2)
    assert (await client.commands.set([Command("roll", "Roll", [sides])]))[0].id == "c:1"

    options = [
        {"name": "sides", "value": {"number": 6}},
        {"name": "who", "value": {"text": ANN}},
        {"name": "loud", "value": {"boolean": True}},
    ]
    used = await got(client, fake, "command", commandName="roll", options=options)
    assert isinstance(used, CommandInteraction)
    sides_given = used.options.get_integer("sides")
    assert sides_given == 6 and type(sides_given) is int
    who = used.options.get_user("who")
    assert who and who.id == ANN and used.options.get_string("x") is None
    with pytest.raises(TypeError, match='"loud" is not a int'):
        used.options.get_integer("loud")
    with pytest.raises(SlyngError, match="first"):
        await used.follow_up("too early")
    reply = await used.reply("You rolled 4", ephemeral=True)
    assert fake.asked("RespondToInteraction")[0].message.ephemeral
    with pytest.raises(SlyngError, match="already answered"):
        await used.reply("again")
    assert reply
    await reply.edit("changed")
    assert fake.asked("EditInteractionMessage")[0].message_id == reply.id
    await used.follow_up("And more")


async def test_defer_and_try_again(connect: Connected) -> None:
    fake, client = await connect()
    used = await got(client, fake, "command", commandName="roll")
    with pytest.raises(SlyngError):
        await used.reply("x")
    assert not used.replied
    fake.on["RespondToInteraction"] = lambda _: {}
    fake.on["EditInteractionMessage"] = lambda _: message(content="done")
    await used.defer(ephemeral=True)
    assert (await used.edit_reply("done")).content == "done"


async def test_form_and_suggestions(connect: Connected) -> None:
    fake, client = await connect()
    fake.on["RespondToInteraction"] = lambda _: {}
    used = await got(client, fake, "command", commandName="feedback")
    await used.show_form(Form("feedback", "Feedback", [FormField("text", "What?")]))
    assert fake.asked("RespondToInteraction")[0].form.fields[0].required
    filled = await got(client, fake, "form", customId="feedback", fields={"text": "More"})
    assert isinstance(filled, FormInteraction) and filled.fields == {"text": "More"}
    typed = [{"name": "sides", "value": {"text": "1"}}]
    asked = await got(client, fake, "autocomplete", focused="sides", options=typed)
    assert (asked.focused.name, asked.focused.value) == ("sides", "1")
    await asked.respond([Choice("Ten", 10)])
    assert fake.asked("RespondToInteraction")[1].choices.items[0].value.number == 10


async def test_clicks(connect: Connected) -> None:
    fake, client = await connect()
    fake.on["RespondToInteraction"] = lambda _: {}
    fake.on["SendMessage"] = lambda _: message(id="m:menu", senderId=ME)
    menu = Menu("pick", [MenuOption("A", "a")])
    sent = await client.channels.cache["channel:general"].send("Pick", components=[[menu]])

    def click(custom_id: str, on: str = "m:menu", **more: Any) -> None:
        fake.send(
            interactionCreate=interaction(
                "component", customId=custom_id, message=message(id=on), **more
            )
        )

    clicks = sent.collect_clicks(check=lambda c: c.custom_id != "no", limit=2, timeout=5)
    click("yes", on="m:other")
    click("no")
    click("pick", values=["a"])
    click("yes")
    seen = []
    async for one in clicks:
        seen.append((one.custom_id, one.component_type))
        await one.defer_update()
    assert seen == [("pick", "select"), ("yes", "button")]
    assert clicks.end_reason == "limit"
    assert await sent.wait_for_click(timeout=0.02) is None
    waiting = asyncio.create_task(sent.wait_for_click())
    await asyncio.sleep(0)
    click("yes")
    assert isinstance(await waiting, ComponentInteraction)


async def test_collectors_end(connect: Connected) -> None:
    fake, client = await connect()
    general = client.channels.cache["channel:general"]
    idle = general.collect_messages(idle=0.05)
    fake.send(messageCreate=message())
    assert len(await idle.wait()) == 1 and idle.end_reason == "idle"
    deleted, closed = general.collect_messages(), client.channels.cache["channel:dm"]
    other = closed.collect_messages()
    fake.send(channelDelete={"id": "channel:general", "serverId": "server:1"})
    assert await deleted.wait() == [] and deleted.end_reason == "deleted"
    await client.close()
    assert await other.wait() == [] and other.end_reason == "closed"
    assert not any(client._listeners.values())


@pytest.fixture
async def storage() -> AsyncIterator[tuple[int, list[bytes]]]:
    """Takes files. What is sent to /full is refused, and /gone hangs up."""
    got: list[bytes] = []

    async def serve(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        head = (await reader.readuntil(b"\r\n\r\n")).decode().lower()
        size = int(head.split("content-length: ")[1].split("\r\n")[0])
        assert "chunked" not in head and "slyng_bot" not in head
        got.append(await reader.readexactly(size))
        if "/gone" not in head:
            status = b"507 Full" if "/full" in head else b"200 OK"
            writer.write(b"HTTP/1.1 " + status + b"\r\ncontent-length: 0\r\n\r\n")
            await writer.drain()
        writer.close()

    started = await asyncio.start_server(serve, "127.0.0.1", 0)
    yield started.sockets[0].getsockname()[1], got
    started.close()


async def test_files(connect: Connected, storage: tuple[int, list[bytes]], tmp_path: Path) -> None:
    fake, client = await connect()
    port, stored = storage
    fake.on["StartUpload"] = lambda _: {
        "uploadId": "u:1",
        "signedUrl": f"http://127.0.0.1:{port}/",
    }
    fake.on["FinishUpload"] = lambda _: {"url": "https://x/f", "filename": "f", "size": "5"}
    fake.on["SendMessage"] = lambda _: message()
    path = tmp_path / "note.md"
    path.write_bytes(b"from a path")
    general = client.channels.cache["channel:general"]
    await general.send(
        files=[
            path,
            str(path),
            b"bytes",
            File(io.BytesIO(b"read whole"), name="a.PNG", width=3),
            File(io.BytesIO(b"only this, not that"), name="b", size=9),
        ]
    )
    assert stored == [b"from a path", b"from a path", b"bytes", b"read whole", b"only this"]
    asked = fake.asked("StartUpload")
    assert [(a.filename, a.mime_type, a.size) for a in asked] == [
        ("note.md", "text/markdown", 11),
        ("note.md", "text/markdown", 11),
        ("file", "application/octet-stream", 5),
        ("a.PNG", "image/png", 10),
        ("b", "application/octet-stream", 9),
    ]
    assert fake.asked("FinishUpload")[3].width == 3
    assert len(fake.asked("SendMessage")[0].body.attachments) == 5

    for where, why in (("full", "storage answered 507"), ("gone", "upload")):
        url = f"http://127.0.0.1:{port}/{where}"
        fake.on["StartUpload"] = lambda _, url=url: {"uploadId": "u", "signedUrl": url}  # type: ignore[misc]
        with pytest.raises(SlyngError, match=why) as caught:
            await general.send(files=[b"hello"])
        assert caught.value.code == "upload_failed"
    with pytest.raises(SlyngError, match="is empty"):
        await general.send(files=[b""])
