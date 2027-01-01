"""Answers !ping with everything a message can have. Started by bot-python.spec.ts."""

import os

from slyng import Client, Embed, File, Message, SlyngError

client = Client(os.environ["SLYNG_URL"])


@client.on("ready")
async def ready(client: Client) -> None:
    print("ready", flush=True)


@client.on("message_create")
async def answer(message: Message) -> None:
    if message.author.bot or message.content != "!ping":
        return
    sent = await message.reply(
        "Pong", embeds=[Embed("Took no time")], files=[File(b"proof", "proof.txt")]
    )
    await message.react("👍")
    await sent.edit("Pong!")
    latest = await message.channel.messages.fetch_many(limit=1)
    try:
        await client.users.send("did:syr:zNobody", "hello")
    except SlyngError as error:
        print(f"refused {error.code}, latest {latest[0].content}", flush=True)


client.run(os.environ["SLYNG_TOKEN"])
