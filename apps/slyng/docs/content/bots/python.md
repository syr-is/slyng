---
title: Bots in Python
description: Install the Python library, run a first bot, and see how commands, buttons, files, grants and errors look in Python.
status: available
since: '1.4'
order: 3
---

`slyng-bot` is the library for bots in Python. It does everything that `@slyng/bot` does for TypeScript, apart from calls: a bot in Python can see who is in a call, but it can't join one. Both libraries share one core for the parts that have to be exactly right, such as signing and staying connected, so they behave alike.

You need Python 3.11 or newer. The library is made for `asyncio`, and it has types for everything.

## Your first bot

First [make the bot account](/bots/quick-start#1-make-the-bot-account) and copy its token. Then install the library. It isn't on PyPI yet, so install the file that comes with each release on GitHub:

```bash
python3 -m venv .venv
.venv/bin/pip install https://github.com/syr-is/slyng/releases/download/v1.4.1/slyng_bot-1.4.1-py3-none-any.whl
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
