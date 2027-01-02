"""Shows one thing in two calls and something else in a third.

Started by bot-python-calls.spec.ts and bot-long-run.spec.ts.

Does what it reads, one command in each line, and says what came of it.
"""

import array
import asyncio
import os
import sys

from slyng import Client, OwnVoiceState, VoiceChannel
from slyng.voice import AudioDecoder, AudioFrame, Call, FfmpegInput, PlayerError, Viewers

client = Client(os.environ["SLYNG_URL"])


def say(*words: object) -> None:
    print(*words, flush=True)


def programme(size: str, hertz: int, look: str = "") -> FfmpegInput:
    picture = ["-re", "-f", "lavfi", "-i", f"testsrc2=size={size}:rate=30{look}"]
    return FfmpegInput([*picture, "-re", "-f", "lavfi", "-i", f"sine=frequency={hertz}"])


# Small pictures: one machine makes three of them and shows them in three browsers.
# With the width alone they would get black bars, to be as high as usual.
OTHER = programme("480x270", 880, ",hue=h=150")


async def join(name: str) -> Call:
    channel = client.channels.cache[os.environ[name]]
    assert isinstance(channel, VoiceChannel)
    call = await channel.join()
    assert channel.call is call
    client.set_voice_state(OwnVoiceState(channel.id, has_screen=True))
    return call


async def loudest(call: Call) -> int:
    """The highest sample anyone in the call sends in the next seconds."""
    decoder, peaks = AudioDecoder(), [0]

    def heard(frame: AudioFrame) -> None:
        peaks.append(max(map(abs, array.array("h", decoder.decode(frame.data))), default=0))

    call.on("audio", heard)
    await asyncio.sleep(3)
    call.off("audio", heard)
    return max(peaks)


@client.on("ready")
async def ready(client: Client) -> None:
    say("ready")
    tv = client.create_broadcast()

    @tv.on("viewers")
    def viewers(change: Viewers) -> None:
        say("viewers", change.watching)

    one, two, three = await join("ONE"), await join("TWO"), await join("THREE")
    tv.attach(one)
    tv.attach(two)
    await asyncio.gather(
        tv.play(os.environ["FILM"], width=640, height=360, allow_files=True, allow_local=True),
        three.play(OTHER, width=480, height=270),
    )
    say("playing", len(tv.calls), three.broadcast)

    while command := (await asyncio.to_thread(sys.stdin.readline)).strip():
        if command == "pause one":
            one.pause()
        elif command == "resume one":
            one.resume()
        elif command == "pause all":
            tv.pause()
        elif command == "resume all":
            tv.resume()
        elif command == "seek one":
            try:
                one.seek(1)
            except PlayerError as error:
                say("refused", error.code)
        elif command == "seek all":
            tv.seek(30)
        elif command == "own player":
            await two.play(OTHER, width=480, height=270)
        elif command == "listen":
            say("heard", await loudest(three))
        elif command.startswith("where"):
            say("at", tv.position, three.position, command)
        elif command == "leave one":
            await one.leave()
        say("done", command, one.player_state, two.player_state, tv.state, len(tv.calls))
    await client.close()
    say("closed", len(client.calls))


client.run(os.environ["SLYNG_TOKEN"])
