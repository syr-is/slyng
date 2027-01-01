"""Commands, buttons, menus and forms that someone used."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Literal, TypeAlias, TypeVar, Unpack

from ._messages import MessageOptions, Ref, body_to_wire, maybe_id
from ._proto import bot_pb2 as pb
from ._read import maybe
from .content import (
    Choice,
    CommandValue,
    Form,
    Menu,
    choices_to_wire,
    form_to_wire,
    value_from_wire,
)
from .errors import SlyngError
from .models import Member, Message, Role, Server, Structure, TextChannel, User, permissions_of

if TYPE_CHECKING:
    from .client import Client

T = TypeVar("T")


class CommandOptions:
    """What someone filled in for a command. Each getter gives None for what was left empty."""

    def __init__(self, interaction: Interaction, data: pb.Interaction) -> None:
        self._interaction = interaction
        self._values = {one.name: value_from_wire(one.value) for one in data.options}
        self.subcommand: str | None = maybe(data, "subcommand")

    def __contains__(self, name: object) -> bool:
        return name in self._values

    def __getitem__(self, name: str) -> CommandValue:
        return self._values[name]

    def get(self, name: str) -> CommandValue | None:
        """Whatever its type."""
        return self._values.get(name)

    def _typed(self, name: str, kind: type[T]) -> T | None:
        value = self._values.get(name)
        if value is None:
            return None
        # A bool is a number too in Python.
        if not isinstance(value, kind) or (isinstance(value, bool) and kind is not bool):
            raise TypeError(f'The option "{name}" is not a {kind.__name__}')
        return value

    def get_string(self, name: str) -> str | None:
        return self._typed(name, str)

    def get_integer(self, name: str) -> int | None:
        return self._typed(name, int)

    def get_number(self, name: str) -> float | None:
        value = self._values.get(name)
        if isinstance(value, int) and not isinstance(value, bool):
            return float(value)
        return self._typed(name, float)

    def get_boolean(self, name: str) -> bool | None:
        return self._typed(name, bool)

    def get_user(self, name: str) -> User | None:
        """May only have an id yet: ``await user.fetch()`` gets the rest."""
        id = self._typed(name, str)
        return self._interaction._client._user(id) if id else None

    def get_channel(self, name: str) -> TextChannel | None:
        """Only has an id when the bot can't read that channel."""
        id = self._typed(name, str)
        return self._interaction._client._channel_by_id(id) if id else None

    def get_role(self, name: str) -> Role | None:
        """Only has an id until ``server.roles.fetch()`` was called."""
        id = self._typed(name, str)
        if not id:
            return None
        server = self._interaction.server
        known = server.roles.cache.get(id) if server else None
        return known or Role(self._interaction._client, id)


class Interaction(Structure):
    """Someone used a command, button, menu or form of the bot."""

    def __init__(self, client: Client, data: pb.Interaction) -> None:
        super().__init__(client)
        self.id = data.id
        self.type = data.type
        self.channel_id = data.channel_id
        self.server_id: str | None = maybe(data, "server_id")
        self.user_id = data.user_id
        self.created_at = datetime.fromisoformat(data.created_at)
        self.permissions = permissions_of(data.permissions)
        """What this person may do in the channel."""

    def __repr__(self) -> str:
        return f"<{type(self).__name__} {self.id} by {self.user_id}>"

    @property
    def user(self) -> User:
        """May only have an id yet: ``await user.fetch()`` gets the rest."""
        return self._client._user(self.user_id)

    @property
    def member(self) -> Member | None:
        return self.server.members.cache.get(self.user_id) if self.server else None

    @property
    def channel(self) -> TextChannel:
        return self._client._channel_by_id(self.channel_id)

    @property
    def server(self) -> Server | None:
        """None in direct messages."""
        return self._client.servers.cache.get(self.server_id or "")


class RepliableInteraction(Interaction):
    """One that is answered with a message: everything but autocomplete."""

    replied = False
    """It has its answer."""
    deferred = False
    """An answer was promised with ``defer()`` or ``defer_update()``."""

    async def _respond(
        self, response: pb.InteractionResponse, *, deferred: bool = False
    ) -> Message | None:
        if self.replied or self.deferred:
            raise SlyngError(
                "already_answered",
                "This interaction was already answered. Use edit_reply() or follow_up()",
            )
        # Before waiting, so that two answers at once don't both go out.
        self.replied, self.deferred = not deferred, deferred
        response.interaction_id = self.id
        try:
            result = await self._client._rpc.respond_to_interaction(response)
        except BaseException:
            self.replied = self.deferred = False
            raise
        return self._own(result.message) if result.HasField("message") else None

    def _own(self, data: pb.Message) -> Message:
        message = self._client._message(data)
        if message.ephemeral:
            message._interaction_id = self.id
        return message

    def _needs_answer(self) -> None:
        if not (self.replied or self.deferred):
            raise SlyngError("not_answered", "Answer with reply() or defer() first")

    async def _body(self, content: str | None, **options: Unpack[MessageOptions]) -> pb.MessageBody:
        return await body_to_wire(self._client._rpc, self.channel_id, content, **options)

    async def reply(
        self,
        content: str | None = None,
        /,
        *,
        ephemeral: bool = False,
        **options: Unpack[MessageOptions],
    ) -> Message | None:
        """Has to happen within 3 seconds. ``ephemeral``: only who used it sees the answer.

        Files are uploaded first, so call ``defer()`` before sending big ones.
        """
        message = pb.InteractionMessage(
            body=await self._body(content, **options), ephemeral=ephemeral
        )
        return await self._respond(pb.InteractionResponse(message=message))

    async def defer(self, *, ephemeral: bool = False) -> None:
        """Shows that the bot is working on it, for up to 15 minutes. Then use ``edit_reply()``."""
        response = pb.InteractionResponse(defer=pb.DeferMessage(ephemeral=ephemeral))
        await self._respond(response, deferred=True)

    async def edit_reply(
        self,
        content: str | None = None,
        /,
        *,
        message: Ref | None = None,
        **options: Unpack[MessageOptions],
    ) -> Message:
        """Changes the answer, or gives it after ``defer()``. With ``message``, a follow-up."""
        self._needs_answer()
        request = pb.EditInteractionMessageRequest(
            interaction_id=self.id,
            message_id=maybe_id(message),
            body=await self._body(content, **options),
        )
        edited = await self._client._rpc.edit_interaction_message(request)
        self.replied = True
        return self._own(edited)

    async def follow_up(
        self,
        content: str | None = None,
        /,
        *,
        ephemeral: bool = False,
        **options: Unpack[MessageOptions],
    ) -> Message:
        """Another message after the answer."""
        self._needs_answer()
        message = pb.InteractionMessage(
            body=await self._body(content, **options), ephemeral=ephemeral
        )
        request = pb.FollowUpRequest(interaction_id=self.id, message=message)
        return self._own(await self._client._rpc.send_follow_up(request))

    async def delete_reply(self, message: Ref | None = None) -> None:
        """Deletes the answer, or the follow-up you name."""
        self._needs_answer()
        ref = pb.InteractionMessageRef(interaction_id=self.id, message_id=maybe_id(message))
        await self._client._rpc.delete_interaction_message(ref)


class _CanShowForm(RepliableInteraction):
    async def show_form(self, form: Form) -> None:
        """Answers with a pop-up form. What comes back is a new interaction."""
        await self._respond(pb.InteractionResponse(form=form_to_wire(form)))


class _CanUpdate(RepliableInteraction):
    def __init__(self, client: Client, data: pb.Interaction) -> None:
        super().__init__(client, data)
        self.custom_id = data.custom_id
        self.message: Message | None = (
            client._message(data.message) if data.HasField("message") else None
        )
        """The message with the button or menu."""

    async def update(
        self, content: str | None = None, /, **options: Unpack[MessageOptions]
    ) -> Message | None:
        """Changes the message with the button instead of sending a new one."""
        message = pb.InteractionMessage(body=await self._body(content, **options))
        return await self._respond(pb.InteractionResponse(update=message))


class CommandInteraction(_CanShowForm):
    def __init__(self, client: Client, data: pb.Interaction) -> None:
        super().__init__(client, data)
        self.command_id = data.command_id
        self.command_name = data.command_name
        self.options = CommandOptions(self, data)


class ComponentInteraction(_CanUpdate, _CanShowForm):
    """A click on a button, or a choice in a menu."""

    def __init__(self, client: Client, data: pb.Interaction) -> None:
        super().__init__(client, data)
        self.values: list[str] = list(data.values)
        """What was picked in a menu."""

    @property
    def component_type(self) -> Literal["button", "select"]:
        for row in self.message.components if self.message else ():
            for one in row:
                if one.custom_id == self.custom_id:
                    return "select" if isinstance(one, Menu) else "button"
        return "select" if self.values else "button"

    async def defer_update(self) -> None:
        """Nothing to say, or not yet: ``edit_reply()`` then changes the message."""
        await self._respond(pb.InteractionResponse(defer_update=pb.Empty()), deferred=True)


class FormInteraction(_CanUpdate):
    def __init__(self, client: Client, data: pb.Interaction) -> None:
        super().__init__(client, data)
        self.fields: dict[str, str] = dict(data.fields)
        """The answers, by the ``custom_id`` of their field."""


@dataclass(frozen=True, slots=True)
class Focused:
    name: str
    value: str


class AutocompleteInteraction(Interaction):
    """Someone is typing an option and wants suggestions."""

    def __init__(self, client: Client, data: pb.Interaction) -> None:
        super().__init__(client, data)
        self.command_id = data.command_id
        self.command_name = data.command_name
        self.options = CommandOptions(self, data)
        value = self.options.get(data.focused)
        self.focused = Focused(data.focused, "" if value is None else str(value))
        """The option being typed, and what it says so far."""

    async def respond(self, choices: Sequence[Choice]) -> None:
        """Up to 25 of them."""
        items = pb.Choices(items=choices_to_wire(choices))
        response = pb.InteractionResponse(interaction_id=self.id, choices=items)
        await self._client._rpc.respond_to_interaction(response)


AnyInteraction: TypeAlias = (
    CommandInteraction | ComponentInteraction | FormInteraction | AutocompleteInteraction
)

_KINDS: dict[str, type[AnyInteraction]] = {
    "command": CommandInteraction,
    "component": ComponentInteraction,
    "form": FormInteraction,
    "autocomplete": AutocompleteInteraction,
}


def interaction_from(client: Client, data: pb.Interaction) -> AnyInteraction | None:
    """None for a kind that is newer than this library."""
    kind = _KINDS.get(data.type)
    return kind(client, data) if kind else None
