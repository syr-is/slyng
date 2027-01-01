# slyng-bot

Make bots for [Slyng](https://github.com/syr-is/slyng) in Python: messages, commands, buttons, menus, forms and moderation.

Needs Python 3.11 or later. Made for `asyncio`, and typed throughout. MIT licensed.

## Quick start

1. Open `/developers` on your Slyng site, create a bot and copy its token. It is shown once.
2. Add the bot to a server from the same page.
3. Install the library and run this:

```sh
pip install https://github.com/syr-is/slyng/releases/download/v1.4.1/slyng_bot-1.4.1-py3-none-any.whl
```

```python
import os

from slyng import Client, Message

client = Client("https://app.slyng.gg")


@client.on("message_create")
async def answer(message: Message) -> None:
    if not message.author.bot and message.content == "!ping":
        await message.reply("Pong!")


client.run(os.environ["SLYNG_TOKEN"])
```

Keep the token out of your code. Anyone who has it controls the bot. If it leaks, revoke it under `/developers`, which disconnects the bot at once.

The [guide](https://docs.slyng.gg/bots/python) goes on from here, and [examples/python-bot](https://github.com/syr-is/slyng/tree/main/examples/python-bot) is a complete bot. Joining calls only works with [@slyng/bot](https://github.com/syr-is/slyng/tree/main/packages/ts/bot) for Node so far.

## Working on it

```sh
python3 -m venv .venv
.venv/bin/pip install -e . --group dev
.venv/bin/pytest
.venv/bin/mypy
.venv/bin/ruff check . && .venv/bin/ruff format --check .
```

What decides, signs and checks is in [packages/rust/slyng-bot-core](../../rust/slyng-bot-core), which the library for TypeScript uses too. It is here as WebAssembly, run by [wasmtime](https://wasmtime.dev). `_tables.py`, `_methods.py`, `_events.py`, `_proto` and `_wasm` are made from it and from `packages/proto/bot.proto`. Don't edit them. Run `pnpm --filter @slyng/bot core:build` instead.
