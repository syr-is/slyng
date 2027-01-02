---
title: Bots in Python
description: Install the Python library, run a first bot, and see how commands, buttons, files, calls, grants and errors look in Python.
status: available
since: '1.4'
order: 3
---

`slyng-bot` is the library for bots in Python. It does everything that `@slyng/bot` does for TypeScript. For [calls](#calls) it needs a second package. Both libraries share one core for the parts that have to be exactly right, such as signing and staying connected, so they behave alike.

You need Python 3.11 or newer. The library is made for `asyncio`, and it has types for everything.

## Your first bot

First [make the bot account](/bots/quick-start#1-make-the-bot-account) and copy its token. Then install the library. It isn't on PyPI yet, so install the file that comes with each release on GitHub:

```bash
python3 -m venv .venv
.venv/bin/pip install https://github.com/syr-is/slyng/releases/download/v1.4.2/slyng_bot-1.4.2-py3-none-any.whl
```

```python file=bot.py
import os

from slyng import Client, Message

client = Client(os.environ["SLYNG_URL"])


@client.on("ready")
async def ready(client: Client) -> None:
    print(f"Here as {client.user.name}" if client.user else "Here")


@client.on("message_create")
async def answer(message: Message) -> None:
    # Without this, two bots could answer each other forever.
    if message.author.bot:
        return
    if message.content == "!ping":
        await message.reply("Pong!")


client.run(os.environ["SLYNG_TOKEN"])
```

```bash
SLYNG_URL=https://chat.example.com SLYNG_TOKEN=paste-the-token-here .venv/bin/python bot.py
```

Write `!ping` in a channel of your server and the bot answers. Stop it with Ctrl+C.

::: warning
Whoever has the token controls the bot. Keep it out of your code and out of Git. If it leaks, revoke it under `/developers`.
:::

`client.run()` starts a loop of its own. If your program has one already, use `await client.start(token)`, which stays until the bot is closed, or `await client.login(token)`, which comes back as soon as the bot is connected. `await client.close()` disconnects.

## Coming from the TypeScript pages

The other pages about bots show TypeScript. The ideas are the same in Python, and so are most names, once you write them the Python way:

| In TypeScript                                         | In Python                                                                            |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `client.on('messageCreate', …)`                       | `@client.on("message_create")`                                                       |
| `client.login(token)`, `client.destroy()`             | `client.run(token)` or `await client.login(token)`, `await client.close()`           |
| `new CommandBuilder().setName('roll')`                | `Command("roll", "Roll a die")`                                                      |
| `interaction.isCommand()`                             | `isinstance(interaction, CommandInteraction)`                                        |
| `interaction.deferReply()`, `interaction.followUp()`  | `interaction.defer()`, `interaction.follow_up()`                                     |
| `channel.send({ content: 'Hi', files: ['a.png'] })`   | `channel.send("Hi", files=["a.png"])`                                                |
| `channel.messages.fetch({ limit: 50 })`               | `channel.messages.fetch_many(limit=50)`                                              |
| `message.awaitComponent({ time: 60_000 })`            | `message.wait_for_click(timeout=60)`                                                 |
| `message.createComponentCollector()`                  | `async for click in message.collect_clicks()`                                        |
| `new Permissions('KICK_MEMBERS').has('KICK_MEMBERS')` | `Permissions.KICK_MEMBERS.allows(Permissions.KICK_MEMBERS)`                          |
| `client.as(grant)`                                    | `client.as_(grant)`                                                                  |
| `client.createBroadcast()`, `player.setVolume(1)`     | `client.create_broadcast()`, `player.set_volume(1)`                                  |
| `null`                                                | `None`                                                                               |
| Milliseconds                                          | Seconds, or a `timedelta` for timeouts and invites. Times are `datetime` with a zone |

## Commands

```python
import random

from slyng import AnyInteraction, Client, Command, CommandInteraction, Option

client = Client("https://chat.example.com")
roll = Command("roll", "Roll a die", [Option("sides", "How many sides", "integer", min=2)])


@client.on("ready")
async def ready(client: Client) -> None:
    await client.commands.set([roll])


@client.on("interaction_create")
async def used(interaction: AnyInteraction) -> None:
    if isinstance(interaction, CommandInteraction) and interaction.command_name == "roll":
        sides = interaction.options.get_integer("sides") or 6
        await interaction.reply(f"You rolled {random.randint(1, sides)}")
```

Answer within 3 seconds. If you need longer, call `await interaction.defer()` first and `edit_reply()` within 15 minutes. With `ephemeral=True` only the person who used the command sees the answer. Use `Subcommand` for commands inside a command, and `interaction.options.subcommand` to see which one it was. What else a command can have is under [Commands](/bots/commands).

## Buttons, menus and forms

Buttons come in rows, so `components` is a list of lists:

```python
from slyng import Button, TextChannel


async def ask(channel: TextChannel) -> None:
    yes = Button("Yes", custom_id="yes", style="success")
    no = Button("No", custom_id="no", style="danger")
    message = await channel.send("Are you coming?", components=[[yes, no]])

    click = await message.wait_for_click(timeout=60)
    if click:
        await click.update(f"You said {click.custom_id}", components=[])
```

`wait_for_click()` gives `None` when the time is up. To take more than one click, go through them:

```python
from slyng import Message


async def count(message: Message) -> None:
    clicks = message.collect_clicks(timeout=60)
    async for click in clicks:
        await click.reply("Noted", ephemeral=True)
    print(f"{len(clicks.collected)} answers")
```

`Menu` and `MenuOption` make a menu, and what was picked is in `click.values`. `await interaction.show_form(Form(…))` opens a form. Its answers come back as a `FormInteraction`, with `fields` as a dictionary.

## Messages and files

```python
from slyng import Embed, File, TextChannel


async def report(channel: TextChannel, chart: bytes) -> None:
    embed = Embed("Report", "All went well", color=0x5865F2).add_field("Errors", "0")
    message = await channel.send(embeds=[embed], files=["report.pdf", File(chart, "chart.png")])
    await message.react("👍")
    await message.edit("Changed")
    await message.start_thread("More about this")

    for old in await channel.messages.fetch_many(limit=50):
        print(old.author.name, old.content)
```

A string in `files` is a path on your computer. Never pass on one that someone sent you.

## Calls

Joining calls and playing things there needs the package `slyng-bot-media`, which comes as one file for each system. It is new in 1.4.1 and has to be the same version as `slyng-bot`. Pick yours from the [release](https://github.com/syr-is/slyng/releases), for example for Linux on an Intel or AMD processor:

```bash
.venv/bin/pip install https://github.com/syr-is/slyng/releases/download/v1.4.2/slyng_bot_media-1.4.2-cp311-abi3-manylinux_2_28_x86_64.whl
```

There are files for macOS, Windows on x64, and Linux on x64 and arm64, where Alpine needs the ones with `musllinux` in their name. To play anything you also need [ffmpeg](/bots/voice-and-video#what-you-need). Without the package, `join()` raises a `SlyngError` with the code `voice_unavailable`, and the rest of your bot works.

```python
import os

from slyng import Client, Message, PlayerError, VoiceChannel

client = Client(os.environ["SLYNG_URL"])


@client.on("message_create")
async def watch(message: Message) -> None:
    command, _, address = message.content.partition(" ")
    place = client.voice_states.get(message.author.id)
    if message.author.bot or command != "!watch" or not place:
        return
    channel = place.channel
    if not isinstance(channel, VoiceChannel):
        return
    call = channel.call or await channel.join()
    try:
        await call.play(address)
    except PlayerError as error:
        await message.reply(f"I can't play that: {error.code}")
        await call.leave()


client.run(os.environ["SLYNG_TOKEN"])
```

Everything in [Sound and video](/bots/voice-and-video) is the same in Python, with names like `can_seek` and `source_change`. Positions are in seconds instead of milliseconds. What `play()` can take are keywords, such as `allow_files=True`, `audio_only=True`, `start=90` or `rewind=2`. Only `parsePlaylist()`, for lists of channels, has no counterpart in Python yet.

Each call has a player of its own. To show the same in several calls, make a broadcast:

```python
from slyng import Client, PlayerError, VoiceChannel
from slyng.voice import Broadcast, Call, Viewers


async def premiere(client: Client, channels: list[VoiceChannel], film: str) -> Broadcast:
    broadcast = client.create_broadcast()

    @broadcast.on("viewers")
    def viewers(change: Viewers) -> None:
        print(change.call.channel_id, "is watching" if change.watching else "isn't watching")

    @broadcast.on("detached")
    def detached(call: Call, error: PlayerError | None) -> None:
        print(call.channel_id, "doesn't show it anymore", error or "")

    for channel in channels:
        broadcast.attach(await channel.join())
    await broadcast.play(film, allow_files=True)
    return broadcast


async def skip_only_here(call: Call, broadcast: Broadcast, film: str) -> None:
    await call.play(film, allow_files=True, start=broadcast.position + 30)
```

With `controls`, viewers get [buttons on the picture](/bots/voice-and-video#buttons-on-the-picture). Your bot hears what they press and decides what to do:

```python
from slyng import VoiceChannel
from slyng.voice import Broadcast, ControlPress


async def with_buttons(broadcast: Broadcast, channel: VoiceChannel, film: str) -> None:
    @broadcast.on("control")
    def control(press: ControlPress) -> None:
        if press.did not in channel.voice_states:
            return
        if press.action == "pause":
            broadcast.pause()
        elif press.action == "resume":
            broadcast.resume()
        elif press.action == "seek" and press.position is not None:
            broadcast.seek(press.position)

    await broadcast.play(film, allow_files=True, controls=["pause", "seek"])
```

`play()` takes an address, a path, a file you opened with `"rb"`, an `async` generator of `bytes`, or `FfmpegInput` with arguments for ffmpeg. `probe()` says what is in a file:

```python
from slyng.voice import Call, Picture, Subtitles, probe


async def film_night(call: Call) -> None:
    media = await probe("film.mkv", allow_files=True)
    await call.play(
        "film.mkv",
        allow_files=True,
        video=[Picture("h264", height=1080, bitrate=5_000_000), Picture("vp8", height=360)],
        audio=media.audio,
        subtitles=[
            *(one for one in media.subtitles if one.text),
            Subtitles(source="film.pt.srt", language="pt", label="Português"),
        ],
    )
```

To hear people, listen to `audio` on the call. `AudioDecoder` turns the packets into samples of 16 bits, left and right in turn, at 48 kHz:

```python
from slyng.voice import AudioDecoder, AudioFrame, Call


def listen(call: Call) -> None:
    decoders: dict[str, AudioDecoder] = {}

    @call.on("audio")
    def heard(frame: AudioFrame) -> None:
        samples = decoders.setdefault(frame.did, AudioDecoder()).decode(frame.data)
        print(frame.did, len(samples))
```

Tell people when your bot listens or records. In many countries you need their consent.

## Act for people

Give the client a `key` from `new_bot_key()` or from `/developers`. Then it can ask people to let it do things in their name. [Act for people](/bots/acting-for-people) explains what they see and what the rules are.

```python
from slyng import AbilityRequest, BotGrant, Client, TextChannel, User


async def ask(client: Client, user: User) -> BotGrant | None:
    why = AbilityRequest("messages.send", "To post your scores", required=True)
    request = await client.request_grant(user, abilities=[why], days=30)
    await user.send("Shall I post your scores for you?", components=[[request.button()]])
    return (await request.answer()).grant


async def post(client: Client, grant: BotGrant, channel: TextChannel) -> None:
    await client.as_(grant).channels.send(channel, "I won 3 to 1")
```

To keep a grant, store `json.dumps(dataclasses.asdict(grant))`, and get it back with `BotGrant(**json.loads(text))`. It has a private key in it. **Keep it as safe as the token.**

## Dashboards and signing in

If your bot has a [dashboard](/bots/dashboards), check the statement that your page got on your server:

```python
from slyng.dashboard import DashboardLaunch, LaunchError, verify_dashboard_launch


async def check(statement: dict[str, object], nonce: str) -> DashboardLaunch | None:
    try:
        return await verify_dashboard_launch(
            statement,
            site="https://chat.example.com",
            audience="https://dashboard.example.com",
            bot="did:syr:z6Mk…",
            nonce=nonce,
        )
    except LaunchError as error:
        print(error.code)
        return None
```

The result is a `dict`. It has `profile` and [`friends`](/bots/dashboards#friends) if the person agreed to share them, so use `.get()` for those. Version 1.4.1 and older refuse a statement with `friends`.

For websites that people [sign in](/bots/sign-in) to, `slyng.sign_in` has `verify_id_token()` and `verify_logout_token()`. In a framework without `asyncio`, such as Flask, wrap the call in `asyncio.run()`.

## Errors

Everything that the site refuses raises a `SlyngError`. Its `code` is the same as in TypeScript, and all of them are in [Limits and errors](/bots/limits). What couldn't be done for a person raises a `GrantError`, which also has a `grant_code`. A mistake in a command, button or form raises a `ValueError` before anything is sent.

```python
from slyng import Member, SlyngError


async def kick(member: Member) -> str:
    try:
        await member.kick("Spam")
    except SlyngError as error:
        if error.code == "forbidden":
            return "I'm not allowed to do that"
        raise
    return "Gone"
```

If one of your listeners fails, the event `error` hears of it. Without a listener for `error`, it is written to the log called `slyng`, and the bot goes on. When the token is revoked, `client.run()` ends with an error.

## A complete example

[examples/python-bot](https://github.com/syr-is/slyng/tree/main/examples/python-bot) has commands, buttons, a form and a grant in one file.
