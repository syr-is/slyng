from __future__ import annotations

import asyncio
import os
import subprocess
import sys
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import grpc
import pytest

from slyng import Client, OwnVoiceState, PlayerError, SlyngError, VoiceChannel, _native
from slyng.voice import (
    AudioDecoder,
    Call,
    FfmpegInput,
    Picture,
    PlaySource,
    SoundTrack,
    Subtitles,
    _wire,
    probe,
)

from .conftest import Connected
from .fake_server import FakeServer, Refusal, until

TALK = "channel:talk"


def is_there() -> bool:
    try:
        _native.load_native()
        return True
    except SlyngError:
        # Where it was built, skipping its tests would hide that it is broken.
        if os.environ.get("SLYNG_NATIVE"):
            raise
        return False


needs_native = pytest.mark.skipif(not is_there(), reason="slyng-bot-media isn't installed")


@pytest.fixture(scope="module")
def film(tmp_path_factory: pytest.TempPathFactory) -> str:
    path = tmp_path_factory.mktemp("film") / "film.ts"
    make = [
        *("ffmpeg", "-loglevel", "error"),
        *("-f", "lavfi", "-i", "testsrc2=size=320x180:duration=10"),
        *("-f", "lavfi", "-i", "sine=duration=10"),
        *("-c:v", "libx264", "-pix_fmt", "yuv420p", "-metadata:s:a:0", "language=eng", str(path)),
    ]
    subprocess.run(make, check=True)
    return str(path)


def voices(fake: FakeServer) -> list[tuple[str, bool | None]]:
    """What the bot said about its calls, in order."""
    said = [frame.voice for frame in fake.frames if frame.HasField("voice")]
    return [(one.channel_id, one.in_call if one.HasField("in_call") else None) for one in said]


# ── Without the package ────────────────────────────────────────────────────


async def test_says_so_without_the_package(
    connect: Connected, monkeypatch: pytest.MonkeyPatch
) -> None:
    _, client = await connect()
    talk = client.channels.cache[TALK]
    assert isinstance(talk, VoiceChannel) and talk.call is None
    monkeypatch.setitem(sys.modules, "slyng_bot_media", None)
    with pytest.raises(SlyngError, match="slyng-bot-media") as caught:
        _native.load_native()
    assert caught.value.code == "voice_unavailable"


async def test_needs_the_same_version(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(sys.modules, "slyng_bot_media", sys)
    versions = {"slyng-bot": "1.4.1", "slyng-bot-media": "1.4.0"}
    monkeypatch.setattr("importlib.metadata.version", versions.__getitem__)
    with pytest.raises(SlyngError, match=r"1\.4\.0 and slyng-bot 1\.4\.1") as caught:
        _native.load_native()
    assert caught.value.code == "voice_unavailable"


async def test_says_again_what_it_could_not(connect: Connected) -> None:
    fake, client = await connect()
    client.set_voice_state(OwnVoiceState(TALK, has_screen=True))
    client.set_voice_state(OwnVoiceState("channel:other"))
    await until(lambda: len(voices(fake)) == 2)
    assert client.voice_state == OwnVoiceState("channel:other")

    def resume(hello: Any, stream: Any) -> None:
        # While it was away, it left one and joined another.
        client._left_call(TALK)
        client.set_voice_state(OwnVoiceState("channel:third"))
        stream.write(resumed={})

    fake.on_hello = resume
    fake.frames.clear()
    resumed = asyncio.create_task(client.wait_for("resumed", timeout=2))
    await asyncio.sleep(0)
    fake.streams[-1].end()
    await resumed
    await until(lambda: len(voices(fake)) == 2)
    assert voices(fake) == [(TALK, False), ("channel:third", True)]


async def test_says_all_of_it_to_a_new_session(connect: Connected) -> None:
    fake, client = await connect()
    for id in (TALK, "channel:other"):
        client.set_voice_state(OwnVoiceState(id))
    await until(lambda: len(voices(fake)) == 2)
    fake.frames.clear()
    fake.streams[-1].end()
    await until(lambda: len(voices(fake)) == 2)
    assert voices(fake) == [(TALK, True), ("channel:other", True)]
    client._left_call(TALK)
    client._left_call("channel:other")
    await until(lambda: len(voices(fake)) == 4)
    # In the words that older sites know, once it is in none.
    assert voices(fake)[2:] == [(TALK, False), ("", None)]


def test_options_as_rust_has_them() -> None:
    options = _wire(
        {
            "video": [Picture("h264", 640)],
            "audio": [SoundTrack(1, "en")],
            "subtitles": [Subtitles(source="a.srt", label="English")],
            "start": 1.5,
            "allow_files": True,
            "rewind": None,
        }
    )
    assert options == (
        '{"video": [{"codec": "h264", "width": 640, "fps": 30, "bitrate": 2500000}], '
        '"audio": [{"index": 1, "language": "en"}], '
        '"subtitles": [{"source": "a.srt", "label": "English"}], '
        '"start": 1500.0, "allowFiles": true}'
    )
    with pytest.raises(TypeError, match="no option called 'volume'"):
        _wire({"volume": 1})  # type: ignore[typeddict-unknown-key]


# ── With it ────────────────────────────────────────────────────────────────


@needs_native
async def test_joining_passes_on_what_goes_wrong(connect: Connected) -> None:
    fake, client = await connect()

    def refuse(_: Any) -> Any:
        raise Refusal(grpc.StatusCode.RESOURCE_EXHAUSTED, "Enough", slyng_code="too_many_calls")

    fake.on["GetVoiceToken"] = refuse
    talk = client.channels.cache[TALK]
    assert isinstance(talk, VoiceChannel)
    with pytest.raises(SlyngError, match="Enough"):
        await talk.join()
    [asked] = fake.asked("GetVoiceToken")
    assert asked.channel_id == TALK and asked.public_key and asked.pq_key_hash
    assert not client.calls and not voices(fake)

    # There is nothing at this address.
    fake.on["GetVoiceToken"] = lambda _: {"url": "ws://127.0.0.1:9", "token": "a.e30.c"}
    with pytest.raises(SlyngError) as caught:
        await talk.join()
    assert caught.value.code == "unavailable"


@needs_native
async def test_cancelled_while_joining(connect: Connected) -> None:
    fake, client = await connect()
    fake.on["GetVoiceToken"] = lambda _: {"url": "ws://127.0.0.1:9", "token": "a.e30.c"}
    joining = asyncio.create_task(client._join_call(TALK))
    await asyncio.sleep(0)
    joining.cancel()
    with pytest.raises(asyncio.CancelledError):
        await joining
    assert not client.calls


@needs_native
async def test_a_broadcast_tells_what_happens(film: str) -> None:
    client = Client("https://slyng.example")
    tv = client.create_broadcast()
    said: list[object] = []

    @tv.on("buffering")
    def buffering() -> None:
        said.append("buffering")

    tv.on("playing", lambda: said.append("playing"))
    tv.on("paused", lambda: said.append("paused"))
    tv.on("ended", lambda: said.append("ended"))
    tv.on("seeked", said.append)
    tv.on("source_change", said.append)
    sound = FfmpegInput(["-f", "lavfi", "-i", "sine=duration=1"])
    await tv.play(sound, audio_only=True)
    assert (tv.state, tv.source) == ("playing", sound)
    await until(lambda: "ended" in said)
    await tv.play(film, allow_files=True)
    assert (tv.can_seek, tv.can_pause, tv.is_live, tv.calls) == (True, True, False, [])
    assert tv.duration and 9.9 < tv.duration < 10.1
    # Listeners have heard of it when these return.
    tv.pause()
    tv.seek(5)
    tv.resume()
    await until(lambda: tv.state == "playing")
    assert 5 <= tv.position < 6
    await tv.stop()
    assert said == [
        *("buffering", sound, "playing", None, "ended", "buffering", film, "playing"),
        *("paused", 5.0, "buffering", "playing", None),
    ]


@needs_native
async def test_plays_what_python_reads(film: str) -> None:
    client = Client("https://slyng.example")
    tv = client.create_broadcast()
    with open(film, "rb") as file:  # noqa: ASYNC230
        await tv.play(file)
        assert (tv.state, tv.source) == ("playing", file)
        with pytest.raises(PlayerError) as caught:
            tv.seek(0)
        assert caught.value.code == "not_seekable"
        await tv.stop()

    async def pieces() -> AsyncIterator[bytes]:
        data = await asyncio.to_thread(Path(film).read_bytes)
        for at in range(0, len(data), 1000):
            yield data[at : at + 1000]

    await tv.play(pieces())
    assert tv.state == "playing"
    await tv.stop()


@needs_native
async def test_fails_with_typed_errors(film: str) -> None:
    client = Client("https://slyng.example")
    tv = client.create_broadcast()

    async def refused(source: PlaySource, **options: Any) -> str:
        with pytest.raises(PlayerError) as caught:
            await tv.play(source, **options)
        return caught.value.code

    assert await refused(film) == "source_refused"
    assert await refused(film, allow_files=True, ffmpeg="/no/ffmpeg") == "ffmpeg_missing"
    with pytest.raises(ValueError, match="minutes"):
        await tv.play(film, rewind=-1)
    with pytest.raises(ValueError):
        tv.set_volume(3)
    with pytest.raises(ValueError, match="no event"):
        tv.on("nothing", print)  # type: ignore[call-overload]
    with pytest.raises(TypeError, match="int"):
        await tv.play(1)  # type: ignore[arg-type]
    starting = asyncio.create_task(refused(film, allow_files=True))
    await asyncio.sleep(0)
    await tv.stop()
    assert await starting == "stopped"


@needs_native
async def test_listeners_that_fail_change_nothing(film: str) -> None:
    client = Client("https://slyng.example")
    errors: list[Exception] = []
    client.on("error", errors.append)
    tv = client.create_broadcast()

    @tv.on("playing")
    async def playing() -> None:
        raise KeyError("mine")

    def changed(source: PlaySource | None) -> None:
        raise KeyError("mine too")

    tv.on("source_change", changed)
    await tv.play(film, allow_files=True)
    await until(lambda: len(errors) == 2)
    tv.off("source_change", changed)
    await tv.stop()
    assert len(errors) == 2


@needs_native
async def test_a_call_that_is_being_taken(film: str) -> None:
    client = Client("https://slyng.example")
    one, other = client.create_broadcast(), client.create_broadcast()
    call = Call(client, TALK)
    with one._media.taking(call, one), pytest.raises(PlayerError) as caught:
        other.attach(call)
    assert caught.value.code == "stopped"


@needs_native
async def test_probe(film: str) -> None:
    with pytest.raises(PlayerError) as caught:
        await probe(film)
    assert caught.value.code == "source_refused"
    info = await probe(film, allow_files=True)
    assert info.duration and 9.9 < info.duration < 10.1
    [picture], [sound] = info.video, info.audio
    assert (picture.codec, picture.width, picture.height, picture.fps) == ("h264", 320, 180, 25)
    assert (sound.language, sound.channels, sound.kind) == ("en", 1, "main")


@needs_native
def test_decodes_sound() -> None:
    decoder = AudioDecoder()
    # 20 ms of nothing, as two channels of 16 bits.
    assert decoder.decode(b"\xf8\xff\xfe") == bytes(960 * 2 * 2)
    assert decoder.decode(b"\xff") == b""
