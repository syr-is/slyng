# Python bot

A bot for [Slyng](https://github.com/syr-is/slyng) in Python. It rolls dice, collects feedback in a form, and writes messages for people who let it. Everything is in `bot.py`.

## Run it

You need Python 3.11 or later.

1. Open `/developers` on your Slyng site, make a bot, add it to a server and copy its token.
2. Copy this folder, and in it run:

```sh
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
SLYNG_URL=https://app.slyng.gg SLYNG_TOKEN=paste-the-token-here .venv/bin/python bot.py
```

`/roll` and `/feedback` work now. For `/say`, the bot needs a key of its own. Make one under **Key** on the bot's page and give it to the bot as `SLYNG_KEY`.

The bot keeps what people allowed in `grants.json`. That file has private keys in it, so keep it as safe as the token.

The [guide](https://docs.slyng.gg/bots/python) explains the library.
