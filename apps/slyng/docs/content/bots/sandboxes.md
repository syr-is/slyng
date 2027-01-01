---
title: Sandboxes
description: Try out changes to your bot in a copy with its own account and its own servers, then bring the settings over to the live bot.
status: available
since: '1.4'
order: 14
---

A sandbox is a second account for your bot, for trying things out. It has its own token, key, commands, dashboard, sign-in, servers and statistics. Whatever goes wrong in it, the bot that people use goes on as before. That one is called Production.

You don't need a sandbox to make a bot. They need Slyng 1.4.1 or newer on your site.

## Make one

1. Open `/developers`, choose your bot, open the menu with **Production** at the top and choose **New sandbox**.
2. Give it a name, such as Staging. Choose whether it starts with the settings of Production, with those of another sandbox, or with nothing.
3. Open **Tokens** and create a token for it.

The same menu switches between Production and the sandboxes. A bot can have 10 of them, unless your host set [another number](/hosting/settings).

Under **Sandbox** you can rename it, reset it or delete it:

- **Last day** is optional. After that day the sandbox is switched off and its programs are disconnected. Nothing is deleted, and a later day turns it on again.
- **Reset** clears the messages in its test servers, and removes what people allowed it and its statistics. Its settings, tokens, key and testers stay.
- **Delete** also deletes its test servers. Production doesn't change.

## Make a test server

Under **Sandbox**, **Make a test server** gives you a private server with the bot already in it. Only people who make or test the bot can join it. You can reset it, which deletes everything that was written there, or delete it. You can have 10 test servers.

You can also add the sandbox to a server that you own. It can't go anywhere else, not even where you may manage the server. A server with a sandbox bot in it can't be handed to a new owner until the bot is gone.

## Who can use it

A sandbox is never public and never on the list of bots. Its commands, buttons, dashboard, sign-in and requests only work for the people who make the bot and for its testers.

To add a tester, open **Sandbox** and enter their username. They get a question on their own `/developers` page and can use the bot once they accept. They don't see its settings. A sandbox can have 25 testers.

In the apps, the sandbox has a badge with its name next to **BOT**, so nobody takes it for the live one.

## Use addresses on your own computer

In a sandbox, the address of the [dashboard](/bots/dashboards) and the addresses for [sign-in](/bots/sign-in) can start with `http://localhost` or `http://127.0.0.1`, also on a live site. Production needs `https`. The address for sign-outs needs `https` in a sandbox too, because the site itself sends something there.

## Tell your program which one it is

New tokens say what they are for. `slyng_live_…` is Production and `slyng_sandbox_…` is a sandbox. Tokens from before have neither, belong to Production and go on working.

With the [bot library](/reference/bot-library) a program can refuse to start with the wrong one:

```typescript
import { Client } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL!, expect: 'sandbox' });

client.on('ready', () => {
	console.log(client.environment); // { kind: 'sandbox', name: 'Staging' }
});

await client.login(process.env.SLYNG_TOKEN!);
```

The same in Python:

```python
import os

from slyng import Client

client = Client(os.environ["SLYNG_URL"], expect="sandbox")


@client.on("ready")
async def ready(client: Client) -> None:
    print(client.environment)  # BotEnvironment(kind='sandbox', name='Staging')


client.run(os.environ["SLYNG_TOKEN"])
```

With the token of the live bot, `login()` fails with the code `wrong_environment`.

## Bring settings to Production

When the sandbox works, open it, choose **Copy settings** and pick Production. You see what is different: profile, commands, dashboard, install permissions and the addresses for sign-in. Choose the parts you want and confirm. It works between any two of them, and also from Production to a sandbox.

These are never copied: tokens, keys, secrets, servers, testers and what people allowed. Addresses on your own computer stay behind when you copy to Production.

In a [team](/bots/teams), developers can't change Production. They propose the copy, and an admin approves it. If either of the two changed in the meantime, the admin is asked to look again.

## Delete the bot

Deleting Production also deletes all its sandboxes and their test servers. Slyng shows you which ones before you confirm.
