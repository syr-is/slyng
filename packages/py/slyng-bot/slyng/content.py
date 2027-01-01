"""What a bot can send: embeds, buttons, menus, forms, commands and files."""

from __future__ import annotations

import os
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, BinaryIO, Literal, TypeAlias

from . import _core as core
from ._proto import bot_pb2 as pb
from ._read import maybe, read
from ._tables import Permissions

# ── Embeds ─────────────────────────────────────────────────────────────────


@dataclass(slots=True)
class EmbedField:
    name: str
    value: str
    inline: bool = False


@dataclass(slots=True)
class Embed:
    """A box with a title, text and pictures. One that arrived can be sent again as it is."""

    title: str | None = None
    description: str | None = None
    url: str | None = None
    color: str | int | None = None
    """``#rrggbb``, or a number such as ``0x5865f2``."""
    thumbnail_url: str | None = None
    image_url: str | None = None
    author_name: str | None = None
    author_icon_url: str | None = None
    footer: str | None = None
    timestamp: datetime | None = None
    fields: list[EmbedField] = field(default_factory=list)
    site_name: str | None = None
    """Only in previews of links."""
    embed_url: str | None = None
    """Only in previews of links."""

    def add_field(self, name: str, value: str, inline: bool = False) -> Embed:
        self.fields.append(EmbedField(name, value, inline))
        return self


def embed_to_wire(embed: Embed) -> pb.Embed:
    color = embed.color
    return pb.Embed(
        title=embed.title,
        description=embed.description,
        url=embed.url,
        color=f"#{color:06x}" if isinstance(color, int) else color,
        thumbnail_url=embed.thumbnail_url,
        image_url=embed.image_url,
        author_name=embed.author_name,
        author_icon_url=embed.author_icon_url,
        footer=embed.footer,
        timestamp=maybe_time(embed.timestamp),
        fields=[pb.EmbedField(name=f.name, value=f.value, inline=f.inline) for f in embed.fields],
        site_name=embed.site_name,
        embed_url=embed.embed_url,
    )


def embed_from_wire(data: pb.Embed) -> Embed:
    embed = read(Embed, data)
    embed.fields = [read(EmbedField, one) for one in data.fields]
    return embed


def maybe_time(time: datetime | None) -> str | None:
    return None if time is None else time_to_wire(time)


def time_to_wire(time: datetime) -> str:
    """Without a time zone it counts as the one of this computer, as everywhere in Python."""
    return time.astimezone(timezone.utc).isoformat(timespec="milliseconds")[:-6] + "Z"


# ── Buttons and menus ──────────────────────────────────────────────────────

ButtonStyle = Literal["primary", "secondary", "success", "danger", "link"]


@dataclass(slots=True)
class Button:
    """A button under a message. With a ``url`` it is a link, otherwise it needs a ``custom_id``."""

    label: str | None = None
    custom_id: str | None = None
    """Comes back in the interaction."""
    style: ButtonStyle | None = None
    url: str | None = None
    emoji: str | None = None
    disabled: bool = False

    def __post_init__(self) -> None:
        if self.url and self.style is None:
            self.style = "link"


@dataclass(slots=True)
class MenuOption:
    label: str
    value: str
    description: str | None = None
    emoji: str | None = None
    selected: bool = False


@dataclass(slots=True)
class Menu:
    """A list to pick from."""

    custom_id: str
    """Comes back in the interaction."""
    options: list[MenuOption]
    placeholder: str | None = None
    min_values: int | None = None
    """How many have to be picked. One, when left out."""
    max_values: int | None = None
    disabled: bool = False


Component: TypeAlias = Button | Menu
Row: TypeAlias = Sequence[Component]
"""One line of buttons and menus under a message."""


def _component_to_wire(one: Component) -> pb.Component:
    if isinstance(one, Menu):
        core.check_built("Menu", {"customId": one.custom_id, "options": [{}] * len(one.options)})
        options = [
            pb.SelectOption(
                label=o.label,
                value=o.value,
                description=o.description,
                emoji=o.emoji,
                selected=o.selected,
            )
            for o in one.options
        ]
        return pb.Component(
            type="select",
            custom_id=one.custom_id,
            options=options,
            placeholder=one.placeholder,
            min_values=one.min_values,
            max_values=one.max_values,
            disabled=one.disabled,
        )
    said = {
        "label": one.label,
        "emoji": one.emoji,
        "style": one.style,
        "url": one.url,
        "customId": one.custom_id,
    }
    core.check_built("Button", {name: value for name, value in said.items() if value is not None})
    return pb.Component(
        type="button",
        custom_id=one.custom_id,
        label=one.label,
        style=one.style,
        url=one.url,
        emoji=one.emoji,
        disabled=one.disabled,
    )


def row_to_wire(row: Row) -> pb.ComponentRow:
    return pb.ComponentRow(components=[_component_to_wire(one) for one in row])


def row_from_wire(data: pb.ComponentRow) -> list[Component]:
    return [_component_from_wire(one) for one in data.components]


def _component_from_wire(data: pb.Component) -> Component:
    if data.type == "select":
        return Menu(
            data.custom_id,
            [read(MenuOption, one) for one in data.options],
            maybe(data, "placeholder"),
            maybe(data, "min_values"),
            maybe(data, "max_values"),
            data.disabled,
        )
    return read(Button, data)


# ── Forms ──────────────────────────────────────────────────────────────────


@dataclass(slots=True)
class FormField:
    custom_id: str
    """What the answer is called in ``interaction.fields``."""
    label: str
    style: Literal["short", "paragraph"] = "short"
    """One line or several."""
    placeholder: str | None = None
    value: str | None = None
    """Already filled in."""
    required: bool = True
    min_length: int | None = None
    max_length: int | None = None


@dataclass(slots=True)
class Form:
    """A pop-up to fill in, as an answer to a command or button."""

    custom_id: str
    title: str
    fields: list[FormField]


def form_to_wire(form: Form) -> pb.Form:
    said = {"customId": form.custom_id, "title": form.title, "fields": [{}] * len(form.fields)}
    core.check_built("Form", said)
    fields = [
        pb.FormField(
            custom_id=f.custom_id,
            label=f.label,
            style=f.style,
            placeholder=f.placeholder,
            value=f.value,
            required=f.required,
            min_length=f.min_length,
            max_length=f.max_length,
        )
        for f in form.fields
    ]
    return pb.Form(custom_id=form.custom_id, title=form.title, fields=fields)


# ── Commands ───────────────────────────────────────────────────────────────

CommandValue: TypeAlias = str | int | float | bool
OptionType = Literal["string", "integer", "number", "boolean", "user", "channel", "role"]


@dataclass(slots=True)
class Choice:
    name: str
    value: CommandValue


@dataclass(slots=True)
class Option:
    """Something to fill in for a command."""

    name: str
    description: str
    type: OptionType = "string"
    required: bool = False
    choices: list[Choice] = field(default_factory=list)
    autocomplete: bool = False
    """Asks the bot for choices while someone types. Answer with ``interaction.respond()``."""
    min: float | None = None
    """The lowest number, or the shortest text."""
    max: float | None = None
    """The highest number, or the longest text."""


@dataclass(slots=True)
class Subcommand:
    name: str
    description: str
    options: list[Option] = field(default_factory=list)


@dataclass(slots=True)
class Command:
    """Something people can do with the bot by typing a slash."""

    name: str
    description: str
    options: Sequence[Option | Subcommand] = ()
    required_permissions: Permissions | None = None
    """Who may use it. Everyone, when left out."""
    bot_permissions: Permissions | None = None
    """What the bot itself can't do it without.

    Where it lacks one of these, people get told so and the bot never hears of it.
    """
    direct_messages: bool = True
    """Whether it also works in a direct message with the bot."""
    id: str | None = None
    """Set by the server."""
    server_id: str | None = None
    """Set by the server, for a command of one server."""


def _value_to_wire(value: CommandValue) -> pb.OptionValue:
    # A bool is a number too in Python.
    if isinstance(value, bool):
        return pb.OptionValue(boolean=value)
    if isinstance(value, str):
        return pb.OptionValue(text=value)
    return pb.OptionValue(number=value)


def value_from_wire(data: pb.OptionValue) -> CommandValue:
    kind = data.WhichOneof("value")
    if kind == "boolean":
        return data.boolean
    if kind != "number":
        return data.text
    return int(data.number) if data.number.is_integer() else data.number


def choices_to_wire(choices: Iterable[Choice]) -> list[pb.CommandChoice]:
    return [pb.CommandChoice(name=c.name, value=_value_to_wire(c.value)) for c in choices]


def _option_to_wire(option: Option | Subcommand) -> pb.CommandOption:
    said = {"name": option.name, "description": option.description}
    if isinstance(option, Subcommand):
        core.check_built("Subcommand", said)
        inside = [_option_to_wire(one) for one in option.options]
        return pb.CommandOption(
            type="subcommand", name=option.name, description=option.description, options=inside
        )
    core.check_built("Option", said)
    return pb.CommandOption(
        type=option.type,
        name=option.name,
        description=option.description,
        required=option.required,
        choices=choices_to_wire(option.choices),
        autocomplete=option.autocomplete,
        min=option.min,
        max=option.max,
    )


def _option_from_wire(data: pb.CommandOption) -> Option | Subcommand:
    if data.type == "subcommand":
        inside = [one for one in map(_option_from_wire, data.options) if isinstance(one, Option)]
        return Subcommand(data.name, data.description, inside)
    kind: Any = data.type
    return Option(
        data.name,
        data.description,
        kind,
        data.required,
        [Choice(c.name, value_from_wire(c.value)) for c in data.choices],
        data.autocomplete,
        maybe(data, "min"),
        maybe(data, "max"),
    )


def bits(permissions: Permissions | None) -> str | None:
    return None if permissions is None else str(int(permissions))


def command_to_wire(command: Command) -> pb.Command:
    core.check_built("Command", {"name": command.name, "description": command.description})
    return pb.Command(
        name=command.name,
        description=command.description,
        options=[_option_to_wire(one) for one in command.options],
        required_permissions=bits(command.required_permissions),
        bot_permissions=bits(command.bot_permissions),
        direct_messages=command.direct_messages,
    )


def command_from_wire(data: pb.Command) -> Command:
    def permissions(name: str) -> Permissions | None:
        text = maybe(data, name)
        return None if text is None else Permissions(int(text or 0))

    return Command(
        data.name,
        data.description,
        [_option_from_wire(one) for one in data.options],
        permissions("required_permissions"),
        permissions("bot_permissions"),
        data.direct_messages if data.HasField("direct_messages") else True,
        data.id,
        maybe(data, "server_id"),
    )


# ── Files ──────────────────────────────────────────────────────────────────


@dataclass(slots=True)
class File:
    """A file to send, with details. Never pass on a path someone sent you."""

    data: str | os.PathLike[str] | bytes | BinaryIO
    """Where it is on this computer, its bytes, or something to read them from."""
    name: str | None = None
    """The name people see. A path brings its own."""
    type: str | None = None
    """Such as ``image/png``. Worked out from the name when left out."""
    size: int | None = None
    """In bytes, for something to read from. Without it all of that is read into memory first."""
    width: int | None = None
    """Of a picture or video, so apps can leave room for it."""
    height: int | None = None


FileInput: TypeAlias = str | os.PathLike[str] | bytes | BinaryIO | File
"""A path, bytes, something to read from, or one of those with details."""


@dataclass(slots=True)
class Attachment:
    """A file that is on the server."""

    url: str
    filename: str
    mime_type: str
    size: int
    width: int | None = None
    height: int | None = None


def attachment_to_wire(one: Attachment) -> pb.Attachment:
    return pb.Attachment(
        url=one.url,
        filename=one.filename,
        mime_type=one.mime_type,
        size=one.size,
        width=one.width,
        height=one.height,
    )
