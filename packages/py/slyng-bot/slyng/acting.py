"""Doing things for people who allowed it."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import timedelta
from typing import TYPE_CHECKING, Literal, Protocol, TypeAlias, Unpack

from . import _core as core
from ._messages import Ref, TextOptions, body_to_wire, id_of, maybe_id, refs
from ._methods import Sign
from ._proto import bot_pb2 as pb
from ._read import read
from .data import CategoryInfo, ChannelInfo, Emoji, RoleInfo, ServerInfo, ThreadInfo
from .grants import BotGrant, identity_of
from .models import Message, reaction_to_wire, seconds_of

if TYPE_CHECKING:
    from .client import Client


@dataclass(frozen=True, slots=True)
class ChannelRef:
    """A channel that the bot can't see itself, and the server it is in."""

    id: str
    server_id: str | None = None


class MessageLike(Protocol):
    """A message, or what is needed to find it again, such as a ``MessageRef``."""

    @property
    def id(self) -> str: ...
    @property
    def channel_id(self) -> str: ...
    @property
    def action_id(self) -> str | None: ...


@dataclass(frozen=True, slots=True)
class MessageRef:
    id: str
    channel_id: str
    action_id: str | None = None
    """Needed to edit it. Changes with every edit."""


AnyMessage: TypeAlias = Message | MessageLike


class _Signer:
    def __init__(self, client: Client, identity: core.Identity) -> None:
        self.client = client
        self.rpc = client._rpc
        self._identity = identity

    def sign(
        self, server_id: str | None = None, action: str | None = None, edits: str | None = None
    ) -> Sign:
        place = core.Place(server_id, action, edits)

        async def sign(call: str, request: bytes) -> bytes:
            return core.sign_call(call, request, self._identity, place)

        return sign


class Acting:
    """Does things for someone, as far as they allowed it: ``client.as_(grant)``.

    Everything is signed with the key of that grant. What isn't covered raises a ``GrantError``.
    """

    def __init__(self, client: Client, grant: BotGrant) -> None:
        signer = _Signer(client, identity_of(grant))
        self.id = grant.did
        """The DID of the person."""
        self.channels = ActingChannels(signer)
        """Messages, reactions and threads, in servers and direct messages."""
        self.directs = ActingDirects(signer)
        """Their conversations."""
        self.servers = ActingServers(signer)
        """Members, channels and roles of servers."""


class _Part:
    def __init__(self, signer: _Signer) -> None:
        self._by = signer


class ActingChannels(_Part):
    """For a channel the bot can't see itself, give a ``ChannelRef``.

    Without its server it counts as a direct message.
    """

    def _server_of(self, channel: Ref) -> str | None:
        if isinstance(channel, ChannelRef):
            return channel.server_id
        known = self._by.client.channels.cache.get(id_of(channel))
        return known.server_id if known else getattr(channel, "server_id", None)

    def _at(
        self, message: AnyMessage, action: str | None = None, edits: str | None = None
    ) -> tuple[pb.MessageRef, Sign]:
        ref = pb.MessageRef(channel_id=message.channel_id, message_id=message.id)
        return ref, self._by.sign(self._server_of(message.channel_id), action, edits)

    def _message(self, data: pb.Message) -> Message:
        """Not kept: it may be in a place that the bot itself can't see."""
        return Message(self._by.client, data)

    async def send(
        self, channel: Ref, content: str | None = None, /, **options: Unpack[TextOptions]
    ) -> Message:
        """Only bots as themselves can use embeds and buttons."""
        id = id_of(channel)
        visible = id if id in self._by.client.channels.cache else None
        body = await body_to_wire(self._by.rpc, visible, content, **options)
        request = pb.SendMessageRequest(channel_id=id, body=body)
        sign = self._by.sign(self._server_of(channel))
        return self._message(await self._by.rpc.send_message(request, sign))

    async def edit(self, message: AnyMessage, content: str) -> Message:
        """Only what this bot sent for them. Gives back the message as it is now."""
        ref, sign = self._at(message, edits=message.action_id)
        request = pb.EditMessageRequest(
            channel_id=ref.channel_id, message_id=ref.message_id, content=content
        )
        return self._message(await self._by.rpc.edit_message(request, sign))

    async def delete(self, message: AnyMessage) -> None:
        """Only what this bot sent for them."""
        await self._by.rpc.delete_message(*self._at(message))

    async def remove(self, message: AnyMessage) -> None:
        """Somebody else's message, as a moderator."""
        await self._by.rpc.delete_message(*self._at(message, action="messages.moderate"))

    async def pin(self, message: AnyMessage) -> None:
        await self._by.rpc.pin_message(*self._at(message))

    async def unpin(self, message: AnyMessage) -> None:
        await self._by.rpc.unpin_message(*self._at(message))

    async def react(self, message: AnyMessage, emoji: str | Emoji) -> None:
        """With an emoji such as 👍, or one from ``server.emojis``."""
        ref, sign = self._at(message)
        await self._by.rpc.add_reaction(reaction_to_wire(ref, emoji), sign)

    async def remove_reaction(self, message: AnyMessage, emoji: str | Emoji) -> None:
        ref, sign = self._at(message)
        request = pb.ReactionRequest(
            channel_id=ref.channel_id,
            message_id=ref.message_id,
            value=emoji if isinstance(emoji, str) else emoji.shortcode,
        )
        await self._by.rpc.remove_reaction(request, sign)

    async def vote(self, message: AnyMessage, options: Sequence[str]) -> None:
        """Their vote in a poll, by the ids of the options. An empty list takes it back."""
        ref, sign = self._at(message)
        request = pb.VotePollRequest(
            channel_id=ref.channel_id, message_id=ref.message_id, options=options
        )
        await self._by.rpc.vote_poll(request, sign)

    async def start_thread(self, message: AnyMessage, name: str) -> ThreadInfo:
        ref, sign = self._at(message)
        request = pb.CreateThreadRequest(
            channel_id=ref.channel_id, message_id=ref.message_id, name=name
        )
        return read(ThreadInfo, await self._by.rpc.create_thread(request, sign))

    async def edit_thread(
        self, thread: Ref, *, name: str | None = None, archived: bool | None = None
    ) -> ThreadInfo:
        request = pb.UpdateThreadRequest(thread_id=id_of(thread), name=name, archived=archived)
        sign = self._by.sign(self._server_of(thread))
        return read(ThreadInfo, await self._by.rpc.update_thread(request, sign))

    async def fetch_messages(
        self,
        channel: Ref,
        *,
        limit: int | None = None,
        before: Ref | None = None,
        after: Ref | None = None,
    ) -> list[Message]:
        """What they can read, as far as the bot can too. Encrypted messages are left out."""
        request = pb.ListMessagesRequest(
            channel_id=id_of(channel),
            limit=limit,
            before=maybe_id(before),
            after=maybe_id(after),
        )
        sign = self._by.sign(self._server_of(channel))
        found = await self._by.rpc.list_messages(request, sign)
        return [self._message(one) for one in found.items]

    async def fetch_message(self, message: AnyMessage) -> Message:
        return self._message(await self._by.rpc.get_message(*self._at(message)))

    async def fetch_pins(self, channel: Ref) -> list[Message]:
        sign = self._by.sign(self._server_of(channel))
        found = await self._by.rpc.list_pins(pb.ChannelRef(channel_id=id_of(channel)), sign)
        return [self._message(one) for one in found.items]


class ActingDirects(_Part):
    async def fetch(self) -> list[ChannelInfo]:
        """Their direct messages and groups that aren't encrypted."""
        found = await self._by.rpc.list_direct_messages(self._by.sign())
        return [read(ChannelInfo, one) for one in found.items]

    async def open(self, user: Ref) -> ChannelInfo:
        """The conversation with this person, which is new if there was none."""
        ref = pb.UserRef(user_id=id_of(user))
        return read(ChannelInfo, await self._by.rpc.open_direct_message(ref, self._by.sign()))


class ActingServers(_Part):
    async def fetch(self) -> list[ServerInfo]:
        """The ones where the bot is too."""
        found = await self._by.rpc.list_servers(self._by.sign())
        return [read(ServerInfo, one) for one in found.items]

    async def kick(self, server: Ref, member: Ref, reason: str | None = None) -> None:
        request = pb.MemberReasonRequest(
            server_id=id_of(server), user_id=id_of(member), reason=reason
        )
        await self._by.rpc.kick_member(request, self._by.sign())

    async def ban(
        self,
        server: Ref,
        member: Ref,
        reason: str | None = None,
        *,
        delete_message_seconds: int | None = None,
    ) -> None:
        request = pb.BanMemberRequest(
            server_id=id_of(server),
            user_id=id_of(member),
            reason=reason,
            delete_seconds=delete_message_seconds,
        )
        await self._by.rpc.ban_member(request, self._by.sign())

    async def unban(self, server: Ref, user: Ref) -> None:
        ref = pb.MemberRef(server_id=id_of(server), user_id=id_of(user))
        await self._by.rpc.unban_member(ref, self._by.sign())

    async def timeout(
        self,
        server: Ref,
        member: Ref,
        duration: float | timedelta | None,
        reason: str | None = None,
    ) -> None:
        """Stops them from writing for so many seconds. None ends it early."""
        if duration is None:
            ref = pb.MemberRef(server_id=id_of(server), user_id=id_of(member))
            await self._by.rpc.remove_timeout(ref, self._by.sign())
            return
        request = pb.TimeoutMemberRequest(
            server_id=id_of(server),
            user_id=id_of(member),
            seconds=seconds_of(duration),
            reason=reason,
        )
        await self._by.rpc.timeout_member(request, self._by.sign())

    async def edit(
        self,
        server: Ref,
        *,
        name: str | None = None,
        icon_url: str | None = None,
        banner_url: str | None = None,
        description: str | None = None,
    ) -> ServerInfo:
        request = pb.UpdateServerRequest(
            server_id=id_of(server),
            name=name,
            icon_url=icon_url,
            banner_url=banner_url,
            description=description,
        )
        return read(ServerInfo, await self._by.rpc.update_server(request, self._by.sign()))

    async def create_channel(
        self,
        server: Ref,
        name: str,
        type: Literal["text", "voice"] | None = None,
        category: Ref | None = None,
    ) -> ChannelInfo:
        request = pb.CreateChannelRequest(
            server_id=id_of(server), name=name, type=type, category_id=maybe_id(category)
        )
        return read(ChannelInfo, await self._by.rpc.create_channel(request, self._by.sign()))

    async def edit_channel(
        self,
        server: Ref,
        channel: Ref,
        *,
        name: str | None = None,
        topic: str | None = None,
        category: Ref | None = None,
        slow_mode_seconds: int | None = None,
    ) -> ChannelInfo:
        """Changes only what you give. An empty ``category`` takes it out of its category."""
        request = pb.UpdateChannelRequest(
            channel_id=id_of(channel),
            name=name,
            topic=topic,
            category_id=maybe_id(category),
            slow_mode_seconds=slow_mode_seconds,
        )
        sign = self._by.sign(id_of(server))
        return read(ChannelInfo, await self._by.rpc.update_channel(request, sign))

    async def delete_channel(self, server: Ref, channel: Ref) -> None:
        ref = pb.ChannelRef(channel_id=id_of(channel))
        await self._by.rpc.delete_channel(ref, self._by.sign(id_of(server)))

    async def order_channels(
        self, server: Ref, channels: Sequence[Ref], category: Ref | None = None
    ) -> None:
        """In this order, from the top, in one category or outside all of them."""
        request = pb.ReorderRequest(
            server_id=id_of(server), ids=refs(channels), category_id=maybe_id(category)
        )
        await self._by.rpc.reorder_channels(request, self._by.sign())

    async def create_category(self, server: Ref, name: str) -> CategoryInfo:
        request = pb.CreateCategoryRequest(server_id=id_of(server), name=name)
        return read(CategoryInfo, await self._by.rpc.create_category(request, self._by.sign()))

    async def rename_category(self, server: Ref, category: Ref, name: str) -> CategoryInfo:
        request = pb.UpdateCategoryRequest(category_id=id_of(category), name=name)
        sign = self._by.sign(id_of(server))
        return read(CategoryInfo, await self._by.rpc.update_category(request, sign))

    async def delete_category(self, server: Ref, category: Ref) -> None:
        ref = pb.CategoryRef(category_id=id_of(category))
        await self._by.rpc.delete_category(ref, self._by.sign(id_of(server)))

    async def create_role(self, server: Ref, name: str, color: str | None = None) -> RoleInfo:
        """A role without permissions: those would still be there after the grant ends."""
        request = pb.CreateRoleRequest(server_id=id_of(server), name=name, color=color)
        return read(RoleInfo, await self._by.rpc.create_role(request, self._by.sign()))

    async def edit_role(
        self, server: Ref, role: Ref, *, name: str | None = None, color: str | None = None
    ) -> RoleInfo:
        request = pb.UpdateRoleRequest(role_id=id_of(role), name=name, color=color)
        sign = self._by.sign(id_of(server))
        return read(RoleInfo, await self._by.rpc.update_role(request, sign))

    async def delete_role(self, server: Ref, role: Ref) -> None:
        ref = pb.RoleRef(role_id=id_of(role))
        await self._by.rpc.delete_role(ref, self._by.sign(id_of(server)))
