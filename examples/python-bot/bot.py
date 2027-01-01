"""A bot with commands, buttons, a form, and something it does for people who allow it."""

import json
import os
import random
from dataclasses import asdict
from pathlib import Path

from slyng import (
    AbilityRequest,
    AnyInteraction,
    BotGrant,
    Button,
    Client,
    Command,
    CommandInteraction,
    ComponentInteraction,
    Form,
    FormField,
    FormInteraction,
    GrantError,
    GrantNews,
    Option,
    SlyngError,
)

# Without a key the bot can't ask anyone, so there is no /say.
KEY = os.environ.get("SLYNG_KEY") or None
client = Client(os.environ.get("SLYNG_URL", "https://app.slyng.gg"), key=KEY)

COMMANDS = [
    Command("roll", "Roll a die", [Option("sides", "How many sides", "integer", min=2)]),
    Command("feedback", "Tell us what could be better"),
]
SAY = Command(
    "say",
    "Let the bot write something as you",
    [Option("text", "What to write", required=True)],
)

GRANTS = Path("grants.json")
"""What people allowed. Whoever can read this file and the token can write as them."""
grants: dict[str, BotGrant] = {}
if GRANTS.exists():
    grants = {one["did"]: BotGrant(**one) for one in json.loads(GRANTS.read_text())}


def save() -> None:
    GRANTS.touch(mode=0o600)
    GRANTS.write_text(json.dumps([asdict(grant) for grant in grants.values()]))


def rolled(sides: int) -> str:
    return f"You rolled {random.randint(1, sides)} of {sides}"


@client.on("ready")
async def ready(client: Client) -> None:
    await client.commands.set([*COMMANDS, SAY] if KEY else COMMANDS)
    name = client.user.name if client.user else "The bot"
    print(f"{name} is ready, in {len(client.servers.cache)} servers", flush=True)


@client.on("interaction_create")
async def used(interaction: AnyInteraction) -> None:
    if isinstance(interaction, CommandInteraction):
        await command(interaction)
    elif isinstance(interaction, ComponentInteraction):
        # The button of /roll remembers how many sides there were.
        await interaction.update(rolled(int(interaction.custom_id.removeprefix("roll:"))))
    elif isinstance(interaction, FormInteraction):
        print("Feedback:", interaction.fields["text"], flush=True)
        await interaction.reply("Thank you!", ephemeral=True)


async def command(interaction: CommandInteraction) -> None:
    if interaction.command_name == "roll":
        sides = interaction.options.get_integer("sides") or 6
        again = Button("Again", custom_id=f"roll:{sides}")
        await interaction.reply(rolled(sides), components=[[again]])
    elif interaction.command_name == "feedback":
        field = FormField("text", "What could be better?", style="paragraph")
        await interaction.show_form(Form("feedback", "Feedback", [field]))
    elif interaction.command_name == "say":
        await say(interaction)


async def say(interaction: CommandInteraction) -> None:
    await interaction.defer(ephemeral=True)
    user = interaction.user
    try:
        if user.id not in grants:
            why = AbilityRequest("messages.send", "To write what you give to /say", required=True)
            request = await client.request_grant(user, abilities=[why])
            await interaction.edit_reply(
                "You have to allow this first.", components=[[request.button()]]
            )
            grant = (await request.answer()).grant
            assert grant
            grants[user.id] = grant
            save()
        text = interaction.options.get_string("text")
        await client.as_(grants[user.id]).channels.send(interaction.channel, text)
        await interaction.edit_reply("Done.", components=[])
    except SlyngError as error:
        ended = ("grant_revoked", "grant_expired", "grant_not_found")
        if isinstance(error, GrantError) and error.grant_code in ended:
            # It ended while the bot was away.
            grants.pop(user.id, None)
            save()
        await interaction.edit_reply(str(error), components=[])


@client.on("grant_ended")
def forget(news: GrantNews) -> None:
    for did in [did for did, grant in grants.items() if grant.id == news.grant_id]:
        del grants[did]
    save()


if __name__ == "__main__":
    client.run(os.environ["SLYNG_TOKEN"])
