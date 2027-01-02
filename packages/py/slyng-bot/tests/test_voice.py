from __future__ import annotations

import asyncio
import json
import math
import os
import subprocess
import sys
from collections.abc import AsyncIterator, Callable
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast

import grpc
import pytest

from slyng import Client, OwnVoiceState, PlayerError, SlyngError, VoiceChannel, _native
from slyng.voice import (
    AudioDecoder,
    Broadcast,
    Call,
    ControlPress,
    FfmpegInput,
    Output,
    Picture,
    PlaySource,
    SoundTrack,
    Subtitles,
    _Media,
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
    for rewind in (math.inf, math.nan, -1):
        with pytest.raises(ValueError, match="can only be a number from 0"):
            _wire({"rewind": rewind})
    assert _wire({"rewind": 0}) == '{"rewind": 0}'
    assert _wire({"controls": ("pause", "seek")}) == '{"controls": ["pause", "seek"]}'
    with pytest.raises(ValueError, match="no control called 'dance'"):
        _wire({"controls": ["dance"]})  # type: ignore[list-item]


class FakeHost:
    """The queue of ``host.rs``, which says that there is something only once."""

    def __init__(self, wake: Callable[[], None]) -> None:
        self.events: list[tuple[int, str, str, None]] = []
        self.wake = wake
        self.is_told = False
        self.last_key = 0

    def key(self) -> int:
        self.last_key += 1
        return self.last_key

    def put(self, key: int, name: str, *values: object) -> None:
        self.events.append((key, name, json.dumps(values), None))
        if not self.is_told:
            self.is_told = True
            self.wake()

    def take(self) -> tuple[int, str, str, None] | None:
        self.is_told = bool(self.events)
        return self.events.pop(0) if self.events else None

    def waiting(self) -> int:
        return len(self.events)


@pytest.fixture
async def media(monkeypatch: pytest.MonkeyPatch) -> tuple[_Media, FakeHost]:
    monkeypatch.setattr("slyng.voice.load_native", lambda: SimpleNamespace(Host=FakeHost))
    made = _Media(asyncio.get_running_loop())
    return made, cast(FakeHost, made.host)


async def test_callbacks_of_tracks_that_fail_change_nothing(
    media: tuple[_Media, FakeHost],
) -> None:
    made, host = media
    client = Client("https://slyng.example")
    errors: list[Exception] = []
    client.on("error", errors.append)
    seen: list[bool] = []

    def watched(_: bool) -> None:
        raise KeyError("mine")

    async def needed() -> None:
        await asyncio.sleep(0)
        raise KeyError("mine too")

    bad, good = Output(client, made, watched, needed), Output(client, made, seen.append)
    one, other = made.add(bad), made.add(good)
    host.put(one, "watched", True)
    host.put(one, "keyframeNeeded")
    host.put(other, "watched", True)
    await until(lambda: len(errors) == 2)
    assert [str(error) for error in errors] == ["'mine'", "'mine too'"]
    host.put(other, "watched", False)
    await until(lambda: seen == [True, False])


async def test_what_comes_all_at_once_leaves_time_for_the_rest(
    media: tuple[_Media, FakeHost],
) -> None:
    made, host = media
    seen: list[bool] = []
    output = Output(Client("https://slyng.example"), made, seen.append)
    key = made.add(output)
    for _ in range(1000):
        host.put(key, "watched", True)
    await asyncio.sleep(0)
    await asyncio.sleep(0)
    assert 0 < len(seen) < 1000
    # But whoever asks for something has heard of all that came before.
    made.now(lambda: host.put(key, "watched", False))
    assert len(seen) == 1001 and seen[-1] is False
    host.put(key, "watched", True)
    await until(lambda: len(seen) == 1002)


async def test_goes_on_after_something_unexpected(media: tuple[_Media, FakeHost]) -> None:
    made, host = media
    seen: list[bool] = []
    output = Output(Client("https://slyng.example"), made, seen.append)
    key = made.add(output)
    problems: list[object] = []
    asyncio.get_running_loop().set_exception_handler(lambda _, about: problems.append(about))
    host.events.append((key, "watched", "no json", None))
    host.put(key, "watched", True)
    await until(lambda: seen == [True])
    assert len(problems) == 1


async def test_says_who_pressed_what(media: tuple[_Media, FakeHost]) -> None:
    made, host = media
    client = Client("https://slyng.example")
    tv = object.__new__(Broadcast)
    call = object.__new__(Call)
    for one in (tv, call):
        one._listeners = {}
        one._client, one._media = client, made
    tv._native = cast(Any, SimpleNamespace(source=1, calls=[call]))
    key, place = made.add(tv), made.add(call)
    heard: list[ControlPress] = []
    tv.on("control", heard.append)
    host.put(key, "control", place, "did:maren", "seek", 1500)
    host.put(key, "control", place, "did:teo", "pause", None)
    await until(lambda: len(heard) == 2)
    assert heard == [
        ControlPress(call, "did:maren", "seek", 1.5),
        ControlPress(call, "did:teo", "pause"),
    ]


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
    await tv.play(film, allow_files=True, controls=["pause", "seek"])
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
