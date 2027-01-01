"""Servers, channels, messages and people, as the bot knows them."""

from __future__ import annotations

import copy
import math
import time
from collections.abc import Callable, Sequence
from datetime import datetime, timedelta, timezone
from typing import TYPE_CHECKING, Literal, Self, Unpack

from ._messages import EditOptions, MessageOptions, Ref, body_to_wire, id_of, maybe_id, refs
from ._proto import bot_pb2 as pb
from ._read import maybe, read, when
from ._tables import MESSAGES_KEPT, TYPING_AGAIN_MS, Permissions
from .collector import Collector
from .content import (
    Attachment,
    Command,
    Component,
    Embed,
    bits,
    command_from_wire,
    command_to_wire,
    embed_from_wire,
    maybe_time,
    row_from_wire,
)
from .data import (
    Ban,
    Emoji,
    Invite,
    MessageInteraction,
    Override,
    Poll,
    PollCount,
    PollOption,
    PollResults,
    PollVoter,
    Presence,
    Reaction,
)
from .errors import SlyngError

if TYPE_CHECKING:
    from .client import Client
    from .interactions import ComponentInteraction
    from .voice import Call


class Structure:
    def __init__(self, client: Client) -> None:
        self._client = client

    def _clone(self) -> Self:
        """How it looks now, for comparing after a change."""
        return copy.copy(self)


NOTHING = Permissions(0)


def permissions_of(text: str) -> Permissions:
    return Permissions(int(text or 0))


# ── People ─────────────────────────────────────────────────────────────────


class User(Structure):
    def __init__(self, client: Client, id: str) -> None:
        super().__init__(client)
        self.id = id
        """Their DID."""
        self.username: str | None = None
        self.display_name: str | None = None
        self.avatar_url: str | None = None
        self.bio: str | None = None
        self.bot = False
        self.partial = True
        """Only the id is known. ``fetch()`` gets the rest."""

    def _patch(self, data: pb.User) -> User:
        self.username = maybe(data, "username")
        self.display_name = maybe(data, "display_name")
        self.avatar_url = maybe(data, "avatar_url")
        self.bio = maybe(data, "bio")
        self.bot = data.bot
        self.partial = False
        return self

    def __repr__(self) -> str:
        return f"<User {self.id} {self.name!r}>"

    def __str__(self) -> str:
        return self.mention

    @property
    def name(self) -> str:
        """What to call them: their display name, username or DID."""
        return self.display_name or self.username or self.id

    @property
    def mention(self) -> str:
        """Mentions them when put in a message."""
        return f"<@{self.id}>"

    @property
    def presence(self) -> Presence | None:
        return self._client.presences.get(self.id)

    async def fetch(self) -> User:
        return await self._client.users.fetch(self.id, force=True)

    async def create_dm(self) -> TextChannel:
        """Their direct messages with the bot."""
        for channel in self._client.channels.cache.values():
            if channel.is_direct() and channel.recipient_id == self.id:
                return channel
        data = await self._client._rpc.open_direct_message(pb.UserRef(user_id=self.id))
        return self._client._channel(data)

    async def send(
        self, content: str | None = None, /, **options: Unpack[MessageOptions]
    ) -> Message:
        """Write to them. Unless they wrote first, it waits in their message requests."""
        return await (await self.create_dm()).send(content, **options)


class VoiceState(Structure):
    """Someone in a call. Each change is a new one."""

    def __init__(self, client: Client, data: pb.VoiceState, *, left: bool = False) -> None:
        super().__init__(client)
        self.user_id = data.user_id
        self.channel_id = None if left else data.channel_id or None
        """None once they left."""
        self.server_id = data.server_id or None
        self.self_mute = data.self_mute
        self.self_deaf = data.self_deaf
        self.server_mute = data.server_mute
        """By a moderator."""
        self.server_deaf = data.server_deaf
        """By a moderator."""
        self.has_camera = data.has_camera
        self.has_screen = data.has_screen

    def __repr__(self) -> str:
        return f"<VoiceState {self.user_id} in {self.channel_id}>"

    @property
    def user(self) -> User:
        return self._client._user(self.user_id)

    @property
    def channel(self) -> TextChannel | None:
        return self._client._channel_by_id(self.channel_id) if self.channel_id else None

    @property
    def server(self) -> Server | None:
        return self._client.servers.cache.get(self.server_id or "")


# ── Messages ───────────────────────────────────────────────────────────────


def _poll(data: pb.Poll) -> Poll:
    options = [read(PollOption, one) for one in data.options]
    return Poll(data.question, options, data.multiple, data.anonymous, when(data.ends_at))


def poll_results(data: pb.PollResults) -> PollResults:
    return PollResults([read(PollCount, one) for one in data.counts], data.voters)


class Message(Structure):
    def __init__(self, client: Client, data: pb.Message) -> None:
        super().__init__(client)
        self.id = data.id
        self.channel_id = data.channel_id
        self.author_id = data.sender_id
        self.created_at = datetime.fromisoformat(data.created_at)
        self.thread_id: str | None = None
        self.missing: str | None = None
        """Only on a message you just sent: the permission without which part of it had no effect.

        ``MENTION_EVERYONE`` when ``@everyone`` told nobody.
        """
        self._interaction_id: str | None = None  # Private replies only change through that.
        self._patch(data)

    def _patch(self, data: pb.Message) -> Message:
        self.type = data.type
        self.content = data.content
        self.embeds: list[Embed] = [embed_from_wire(one) for one in data.embeds]
        self.components: list[list[Component]] = [row_from_wire(row) for row in data.components]
        self.attachments: list[Attachment] = [read(Attachment, one) for one in data.attachments]
        self.reactions: list[Reaction] = [read(Reaction, one) for one in data.reactions]
        self.reply_to: list[str] = list(data.reply_to)
        """The ids of the messages this one answers."""
        self.mentions: list[str] = list(data.mentions)
        """The DIDs of whoever is mentioned, and ``everyone``."""
        self.poll: Poll | None = _poll(data.poll) if data.HasField("poll") else None
        results = data.HasField("poll_results")
        self.poll_results: PollResults | None = poll_results(data.poll_results) if results else None
        self.interaction: MessageInteraction | None = (
            read(MessageInteraction, data.interaction) if data.HasField("interaction") else None
        )
        """The command or button this message answers."""
        if data.HasField("thread"):
            self.thread_id = self._client._thread(data.thread).id
        self.pinned = data.pinned
        self.deleted = data.deleted
        self.ephemeral = data.ephemeral
        """Only one person sees it, and it isn't stored."""
        self.edited_at: datetime | None = when(data.edited_at)
        self.via_bot: str | None = maybe(data, "via_bot")
        """The DID of the bot that sent it for the author, if it was one. The site says so."""
        self.action_id: str | None = maybe(data, "action_id")
        """The signed action behind it."""
        self.missing = maybe(data, "missing") or self.missing
        return self

    def __repr__(self) -> str:
        return f"<Message {self.id} by {self.author_id} in {self.channel_id}>"

    def __str__(self) -> str:
        return self.content

    @property
    def author(self) -> User:
        """Who wrote it. In ``message_create`` their name and picture are there already."""
        return self._client._user(self.author_id)

    @property
    def member(self) -> Member | None:
        """The author in this server, if the bot has seen them there."""
        return self.server.members.cache.get(self.author_id) if self.server else None

    @property
    def channel(self) -> TextChannel:
        return self._client._channel_by_id(self.channel_id)

    @property
    def server(self) -> Server | None:
        """None in direct messages."""
        return self.channel.server

    @property
    def thread(self) -> ThreadChannel | None:
        thread = self._client.channels.cache.get(self.thread_id or "")
        return thread if isinstance(thread, ThreadChannel) else None

    def is_mentioned(self, user: Ref) -> bool:
        """Whether it mentions this person by name, or everyone."""
        return id_of(user) in self.mentions or "everyone" in self.mentions

    @property
    def _ref(self) -> pb.MessageRef:
        return pb.MessageRef(channel_id=self.channel_id, message_id=self.id)

    async def fetch(self) -> Message:
        return await self.channel.messages.fetch(self.id)

    async def reply(
        self, content: str | None = None, /, **options: Unpack[MessageOptions]
    ) -> Message:
        options.setdefault("reply_to", self.id)
        return await self.channel.send(content, **options)

    async def edit(self, content: str | None = None, /, **options: Unpack[EditOptions]) -> Message:
        """Changes only the parts you give."""
        rpc = self._client._rpc
        body = await body_to_wire(rpc, self.channel_id, content, **options)
        if self._interaction_id:
            private = pb.EditInteractionMessageRequest(
                interaction_id=self._interaction_id, message_id=self.id, body=body
            )
            return self._patch(await rpc.edit_interaction_message(private))
        edit = pb.EditMessageRequest(
            channel_id=self.channel_id,
            message_id=self.id,
            content=content,
            embeds=body.embeds,
            components=body.components,
            clear_embeds=body.clear_embeds,
            clear_components=body.clear_components,
        )
        return self._patch(await rpc.edit_message(edit))

    async def delete(self) -> None:
        if self._interaction_id:
            ref = pb.InteractionMessageRef(interaction_id=self._interaction_id, message_id=self.id)
            await self._client._rpc.delete_interaction_message(ref)
        else:
            await self._client._rpc.delete_message(self._ref)

    async def react(self, emoji: str | Emoji) -> None:
        """With an emoji such as 👍, or one from ``server.emojis``."""
        await self._client._rpc.add_reaction(reaction_to_wire(self._ref, emoji))

    async def remove_reaction(self, emoji: str | Emoji) -> None:
        """Takes back the bot's own reaction."""
        await self._client._rpc.remove_reaction(reaction_to_wire(self._ref, emoji))

    async def pin(self) -> None:
        await self._client._rpc.pin_message(self._ref)

    async def unpin(self) -> None:
        await self._client._rpc.unpin_message(self._ref)

    async def start_thread(self, name: str) -> ThreadChannel:
        request = pb.CreateThreadRequest(channel_id=self.channel_id, message_id=self.id, name=name)
        thread = self._client._thread(await self._client._rpc.create_thread(request))
        self.thread_id = thread.id
        return thread

    async def end_poll(self) -> None:
        await self._client._rpc.end_poll(self._ref)

    async def fetch_voters(
        self, option: str, *, limit: int | None = None, offset: int | None = None
    ) -> list[PollVoter]:
        """Who picked an option. Not for anonymous polls."""
        request = pb.ListPollVotersRequest(
            channel_id=self.channel_id,
            message_id=self.id,
            option=option,
            limit=limit,
            offset=offset,
        )
        found = await self._client._rpc.list_poll_voters(request)
        return [read(PollVoter, one) for one in found.items]

    def collect_clicks(
        self,
        *,
        check: Callable[[ComponentInteraction], bool] | None = None,
        timeout: float | None = None,
        idle: float | None = None,
        limit: int | None = None,
    ) -> Collector[ComponentInteraction]:
        """Clicks on this message's buttons and menus. Times are in seconds."""
        return Collector(
            self._client,
            "interaction_create",
            lambda i: (
                i if i.type == "component" and i.message and i.message.id == self.id else None
            ),
            channel_id=self.channel_id,
            message_id=self.id,
            check=check,
            timeout=timeout,
            idle=idle,
            limit=limit,
        )

    async def wait_for_click(
        self,
        *,
        check: Callable[[ComponentInteraction], bool] | None = None,
        timeout: float | None = None,
    ) -> ComponentInteraction | None:
        """The next click, or None when the time is up."""
        return await self.collect_clicks(check=check, timeout=timeout, limit=1).first()


def reaction_to_wire(ref: pb.MessageRef, emoji: str | Emoji) -> pb.ReactionRequest:
    request = pb.ReactionRequest(channel_id=ref.channel_id, message_id=ref.message_id)
    if isinstance(emoji, str):
        request.value, request.kind = emoji, "unicode"
    else:
        request.value, request.kind = emoji.shortcode, "custom_emoji"
        request.image_url = emoji.url
    return request


# ── Channels ───────────────────────────────────────────────────────────────


class ChannelMessages:
    def __init__(self, client: Client, channel_id: str) -> None:
        self._client = client
        self._channel_id = channel_id
        self.cache: dict[str, Message] = {}
        """The latest ones the bot has seen."""

    def _add(self, message: Message) -> None:
        self.cache[message.id] = message
        if len(self.cache) > MESSAGES_KEPT:
            del self.cache[next(iter(self.cache))]

    async def fetch(self, id: str) -> Message:
        ref = pb.MessageRef(channel_id=self._channel_id, message_id=id)
        return self._client._message(await self._client._rpc.get_message(ref))

    async def fetch_many(
        self, *, limit: int | None = None, before: Ref | None = None, after: Ref | None = None
    ) -> list[Message]:
        """One page. With ``before`` or ``after``, only messages on that side of this one."""
        request = pb.ListMessagesRequest(
            channel_id=self._channel_id,
            limit=limit,
            before=maybe_id(before),
            after=maybe_id(after),
        )
        found = await self._client._rpc.list_messages(request)
        return [self._client._message(one) for one in found.items]

    async def pins(self) -> list[Message]:
        found = await self._client._rpc.list_pins(pb.ChannelRef(channel_id=self._channel_id))
        return [self._client._message(one) for one in found.items]

    async def delete(self, message: Ref) -> None:
        ref = pb.MessageRef(channel_id=self._channel_id, message_id=id_of(message))
        await self._client._rpc.delete_message(ref)


class TextChannel(Structure):
    """Anywhere people write: text channels, voice channels, threads and direct messages."""

    def __init__(self, client: Client, id: str) -> None:
        super().__init__(client)
        self.id = id
        self.type = "text"
        self.name: str | None = None
        self.topic: str | None = None
        self.server_id: str | None = None
        self.category_id: str | None = None
        self.position = 0
        self.slow_mode_seconds = 0
        self.last_message_at: datetime | None = None
        self.created_at: datetime | None = None
        self.recipient_id: str | None = None
        """The other person, in direct messages."""
        self.partial = True
        """Only the id is known."""
        self.messages = ChannelMessages(client, id)
        self._typed_at = -math.inf

    def _patch(self, data: pb.Channel) -> None:
        self.type = data.type
        self.name = maybe(data, "name")
        self.topic = maybe(data, "topic")
        self.server_id = maybe(data, "server_id")
        self.category_id = maybe(data, "category_id")
        self.position = data.position
        self.slow_mode_seconds = data.slow_mode_seconds
        self.last_message_at = when(data.last_message_at)
        self.created_at = when(data.created_at)
        self.recipient_id = maybe(data, "other_user_id")
        self.partial = False

    def __repr__(self) -> str:
        return f"<{type(self).__name__} {self.id} {self.name!r}>"

    def __str__(self) -> str:
        return self.name or self.id

    def is_direct(self) -> bool:
        return self.type == "direct"

    @property
    def server(self) -> Server | None:
        return self._client.servers.cache.get(self.server_id or "")

    @property
    def recipient(self) -> User | None:
        return self._client._user(self.recipient_id) if self.recipient_id else None

    async def send(
        self, content: str | None = None, /, **options: Unpack[MessageOptions]
    ) -> Message:
        rpc = self._client._rpc
        body = await body_to_wire(rpc, self.id, content, **options)
        request = pb.SendMessageRequest(channel_id=self.id, body=body)
        return self._client._message(await rpc.send_message(request))

    def show_typing(self) -> None:
        """Shows the bot as typing for a few seconds. Calling it more often does no harm."""
        now = time.monotonic()
        if now - self._typed_at < TYPING_AGAIN_MS / 1000:
            return
        self._typed_at = now
        self._client._send(pb.ClientFrame(typing=pb.StartTyping(channel_id=self.id)))

    async def purge(self, count: int, check: Callable[[Message], bool] | None = None) -> int:
        """Deletes the latest messages one by one, looking back through at most ``count`` of them.

        Gives back how many went.
        """
        deleted = 0
        before: Message | None = None
        left = count
        while left > 0:
            asked = min(left, 50)
            page = await self.messages.fetch_many(limit=asked, before=before)
            for message in page:
                if message.deleted or (check and not check(message)):
                    continue
                await message.delete()
                deleted += 1
            if len(page) < asked:
                break
            before = min(page, key=lambda message: message.created_at)
            left -= len(page)
        return deleted

    async def create_poll(
        self,
        question: str,
        options: Sequence[str],
        *,
        hours: int,
        multiple: bool = False,
        anonymous: bool = False,
    ) -> Message:
        """With ``multiple`` people can pick several."""
        request = pb.CreatePollRequest(
            channel_id=self.id,
            question=question,
            options=options,
            hours=hours,
            multiple=multiple,
            anonymous=anonymous,
        )
        return self._client._message(await self._client._rpc.create_poll(request))

    async def edit(
        self,
        *,
        name: str | None = None,
        topic: str | None = None,
        category: Ref | None = None,
        slow_mode_seconds: int | None = None,
    ) -> Self:
        """Changes only what you give. An empty ``category`` takes it out of its category."""
        request = pb.UpdateChannelRequest(
            channel_id=self.id,
            name=name,
            topic=topic,
            category_id=maybe_id(category),
            slow_mode_seconds=slow_mode_seconds,
        )
        self._patch(await self._client._rpc.update_channel(request))
        return self

    async def delete(self) -> None:
        await self._client._rpc.delete_channel(pb.ChannelRef(channel_id=self.id))

    async def fetch_threads(self) -> list[ThreadChannel]:
        found = await self._client._rpc.list_threads(pb.ChannelRef(channel_id=self.id))
        return [self._client._thread(one) for one in found.items]

    async def fetch_my_permissions(self) -> Permissions:
        """What the bot may do here."""
        if not self.server_id:
            raise SlyngError("invalid", "Only channels of a server have permissions")
        request = pb.PermissionsRequest(server_id=self.server_id, channel_id=self.id)
        found = await self._client._rpc.get_my_permissions(request)
        return permissions_of(found.permissions)

    def collect_messages(
        self,
        *,
        check: Callable[[Message], bool] | None = None,
        timeout: float | None = None,
        idle: float | None = None,
        limit: int | None = None,
    ) -> Collector[Message]:
        """Messages in this channel. Times are in seconds."""
        return Collector(
            self._client,
            "message_create",
            lambda m: m if m.channel_id == self.id else None,
            channel_id=self.id,
            check=check,
            timeout=timeout,
            idle=idle,
            limit=limit,
        )

    async def wait_for_message(
        self, *, check: Callable[[Message], bool] | None = None, timeout: float | None = None
    ) -> Message | None:
        """The next message, or None when the time is up. The bot's own count too."""
        return await self.collect_messages(check=check, timeout=timeout, limit=1).first()

    def collect_clicks(
        self,
        *,
        check: Callable[[ComponentInteraction], bool] | None = None,
        timeout: float | None = None,
        idle: float | None = None,
        limit: int | None = None,
    ) -> Collector[ComponentInteraction]:
        """Clicks on any of the bot's buttons and menus in this channel."""
        return Collector(
            self._client,
            "interaction_create",
            lambda i: i if i.type == "component" and i.channel_id == self.id else None,
            channel_id=self.id,
            check=check,
            timeout=timeout,
            idle=idle,
            limit=limit,
        )


class ThreadChannel(TextChannel):
    def __init__(self, client: Client, id: str) -> None:
        super().__init__(client, id)
        self.parent_id: str | None = None
        self.root_message_id: str | None = None
        """The message it was started from."""
        self.created_by: str | None = None
        self.message_count = 0
        self.active_until: datetime | None = None
        """When it goes quiet, unless someone writes."""

    def _patch(self, data: pb.Channel) -> None:
        super()._patch(data)
        self.parent_id = maybe(data, "parent_id") or self.parent_id
        self._find_server()

    def _patch_thread(self, data: pb.Thread) -> ThreadChannel:
        self.type = "thread"
        self.name = data.name
        self.parent_id = data.parent_id
        self.root_message_id = maybe(data, "root_message_id")
        self.created_by = data.created_by
        self.message_count = data.message_count
        self.last_message_at = when(data.last_message_at)
        self.active_until = when(data.active_until)
        self._find_server()
        self.partial = False
        return self

    def _find_server(self) -> None:
        if self.server_id is None and self.parent:
            self.server_id = self.parent.server_id

    @property
    def parent(self) -> TextChannel | None:
        return self._client.channels.cache.get(self.parent_id or "")

    @property
    def archived(self) -> bool:
        return self.active_until is not None and self.active_until <= datetime.now(timezone.utc)

    async def _update(self, name: str | None, archived: bool | None) -> ThreadChannel:
        request = pb.UpdateThreadRequest(thread_id=self.id, name=name, archived=archived)
        return self._patch_thread(await self._client._rpc.update_thread(request))

    async def rename(self, name: str) -> ThreadChannel:
        return await self._update(name, None)

    async def set_archived(self, archived: bool = True) -> ThreadChannel:
        return await self._update(None, archived)


class VoiceChannel(TextChannel):
    """A channel for calls."""

    @property
    def voice_states(self) -> dict[str, VoiceState]:
        """Who is in the call."""
        return self._client._voice_states_in(lambda state: state.channel_id == self.id)

    @property
    def call(self) -> Call | None:
        """The bot's own call here, if it is in it."""
        return self._client.calls.get(self.id)

    async def join(self) -> Call:
        """Joins the call, and stays in any others. Needs the package ``slyng-bot-media``.

        The bot leaves this one with ``call.leave()``, and ``call.play()`` plays something in it.
        Raises ``too_many_calls`` when the site doesn't allow the bot any more at once.
        """
        return await self._client._join_call(self.id)


# ── Members ────────────────────────────────────────────────────────────────


class Member(Structure):
    def __init__(self, client: Client, data: pb.Member, server_id: str) -> None:
        super().__init__(client)
        self.id = data.user_id
        """Their DID."""
        self.server_id = server_id
        self.joined_at: datetime | None = None
        self._patch(data)

    def _patch(self, data: pb.Member) -> Member:
        self.nickname: str | None = maybe(data, "nickname")
        self.role_ids: list[str] = list(data.role_ids)
        self.joined_at = when(data.joined_at) or self.joined_at
        self.timeout_until: datetime | None = when(data.timeout_until)
        self.voice_muted = data.voice_muted
        """By a moderator, in every call of the server."""
        self.voice_deafened = data.voice_deafened
        """By a moderator, in every call of the server."""
        return self

    def __repr__(self) -> str:
        return f"<Member {self.id} {self.display_name!r} of {self.server_id}>"

    def __str__(self) -> str:
        return self.mention

    @property
    def mention(self) -> str:
        """Mentions them when put in a message."""
        return f"<@{self.id}>"

    @property
    def user(self) -> User:
        return self._client._user(self.id)

    @property
    def server(self) -> Server | None:
        return self._client.servers.cache.get(self.server_id)

    @property
    def display_name(self) -> str:
        """What to call them here."""
        return self.nickname or self.user.name

    @property
    def roles(self) -> list[Role]:
        """The ones that were fetched. See ``server.roles.fetch()``."""
        roles = self.server.roles.cache if self.server else {}
        return [roles[id] for id in self.role_ids if id in roles]

    def has_role(self, role: Ref) -> bool:
        return id_of(role) in self.role_ids

    def _role(self, role: Ref) -> pb.MemberRoleRequest:
        return pb.MemberRoleRequest(server_id=self.server_id, user_id=self.id, role_id=id_of(role))

    async def add_roles(self, *roles: Ref) -> None:
        for role in roles:
            await self._client._rpc.add_member_role(self._role(role))

    async def remove_roles(self, *roles: Ref) -> None:
        for role in roles:
            await self._client._rpc.remove_member_role(self._role(role))

    async def kick(self, reason: str | None = None) -> None:
        await self._client._rpc.kick_member(
            pb.MemberReasonRequest(server_id=self.server_id, user_id=self.id, reason=reason)
        )

    async def ban(
        self, reason: str | None = None, *, delete_message_seconds: int | None = None
    ) -> None:
        """Also deletes what they wrote in the last ``delete_message_seconds``."""
        request = pb.BanMemberRequest(
            server_id=self.server_id,
            user_id=self.id,
            reason=reason,
            delete_seconds=delete_message_seconds,
        )
        await self._client._rpc.ban_member(request)

    async def timeout(self, duration: float | timedelta | None, reason: str | None = None) -> None:
        """Stops them from writing for so many seconds. None ends it early."""
        if duration is None:
            ref = pb.MemberRef(server_id=self.server_id, user_id=self.id)
            await self._client._rpc.remove_timeout(ref)
            return
        request = pb.TimeoutMemberRequest(
            server_id=self.server_id, user_id=self.id, seconds=seconds_of(duration), reason=reason
        )
        await self._client._rpc.timeout_member(request)

    async def set_mute(self, on: bool = True) -> None:
        """Nobody hears them in this server's calls until you undo it.

        They can still show a picture.
        """
        request = pb.SetMemberVoiceRequest(server_id=self.server_id, user_id=self.id, on=on)
        await self._client._rpc.set_member_mute(request)

    async def set_deaf(self, on: bool = True) -> None:
        """They hear and see nobody in this server's calls until you undo it."""
        request = pb.SetMemberVoiceRequest(server_id=self.server_id, user_id=self.id, on=on)
        await self._client._rpc.set_member_deaf(request)

    async def purge(self, seconds: int) -> None:
        """Deletes what they wrote in the whole server in the last so many seconds."""
        request = pb.PurgeMessagesRequest(
            server_id=self.server_id, user_id=self.id, seconds=seconds
        )
        await self._client._rpc.purge_messages(request)


def seconds_of(duration: float | timedelta) -> int:
    return math.ceil(duration.total_seconds() if isinstance(duration, timedelta) else duration)


class _OfServer:
    def __init__(self, server: Server) -> None:
        self._server = server
        self._client = server._client

    @property
    def _ref(self) -> pb.ServerRef:
        return pb.ServerRef(server_id=self._server.id)


class ServerMembers(_OfServer):
    def __init__(self, server: Server) -> None:
        super().__init__(server)
        self.cache: dict[str, Member] = {}
        """Those the bot came across. ``fetch_many()`` gets more."""

    def _add(self, data: pb.Member) -> Member:
        known = self.cache.get(data.user_id)
        if known:
            return known._patch(data)
        member = self.cache[data.user_id] = Member(self._client, data, self._server.id)
        return member

    @property
    def me(self) -> Member | None:
        """The bot itself."""
        return self.cache.get(self._client.user.id) if self._client.user else None

    async def fetch(self, id: str) -> Member:
        for member in await self.fetch_many(query=id):
            if member.id == id:
                return member
        raise SlyngError("not_found", f"{id} is not in this server", "ListMembers")

    async def fetch_many(
        self, *, query: str | None = None, limit: int | None = None, offset: int | None = None
    ) -> list[Member]:
        """One page. ``query`` looks in ids and nicknames."""
        request = pb.ListMembersRequest(
            server_id=self._server.id, query=query, limit=limit, offset=offset
        )
        found = await self._client._rpc.list_members(request)
        return [self._add(one) for one in found.items]

    async def kick(self, user: Ref, reason: str | None = None) -> None:
        request = pb.MemberReasonRequest(
            server_id=self._server.id, user_id=id_of(user), reason=reason
        )
        await self._client._rpc.kick_member(request)

    async def ban(
        self,
        user: Ref,
        reason: str | None = None,
        *,
        delete_message_seconds: int | None = None,
    ) -> None:
        """Also works for someone who isn't in the server."""
        request = pb.BanMemberRequest(
            server_id=self._server.id,
            user_id=id_of(user),
            reason=reason,
            delete_seconds=delete_message_seconds,
        )
        await self._client._rpc.ban_member(request)

    async def unban(self, user: Ref) -> None:
        ref = pb.MemberRef(server_id=self._server.id, user_id=id_of(user))
        await self._client._rpc.unban_member(ref)

    async def bans(
        self, *, query: str | None = None, limit: int | None = None, offset: int | None = None
    ) -> list[Ban]:
        request = pb.ListMembersRequest(
            server_id=self._server.id, query=query, limit=limit, offset=offset
        )
        return [read(Ban, one) for one in (await self._client._rpc.list_bans(request)).items]


# ── Roles ──────────────────────────────────────────────────────────────────


class Role(Structure):
    def __init__(self, client: Client, id: str) -> None:
        super().__init__(client)
        self.id = id
        self.server_id = ""
        self.name = ""
        self.color: str | None = None
        self.position = 0
        self.allow = Permissions(0)
        self.deny = Permissions(0)
        self.is_default = False
        """The one everybody has."""
        self.partial = True
        """Only the id is known. See ``server.roles.fetch()``."""

    def _patch(self, data: pb.Role) -> Role:
        self.server_id = data.server_id
        self.name = data.name
        self.color = maybe(data, "color")
        self.position = data.position
        self.allow = permissions_of(data.permissions_allow)
        self.deny = permissions_of(data.permissions_deny)
        self.is_default = data.is_default
        self.partial = False
        return self

    def __repr__(self) -> str:
        return f"<Role {self.id} {self.name!r}>"

    def __str__(self) -> str:
        return self.name or self.id

    async def edit(
        self,
        *,
        name: str | None = None,
        color: str | None = None,
        allow: Permissions | None = None,
        deny: Permissions | None = None,
    ) -> Role:
        request = pb.UpdateRoleRequest(
            role_id=self.id,
            name=name,
            color=color,
            permissions_allow=bits(allow),
            permissions_deny=bits(deny),
        )
        return self._patch(await self._client._rpc.update_role(request))

    async def delete(self) -> None:
        await self._client._rpc.delete_role(pb.RoleRef(role_id=self.id))


class ServerRoles(_OfServer):
    def __init__(self, server: Server) -> None:
        super().__init__(server)
        self.cache: dict[str, Role] = {}
        """Filled by ``fetch()``, and kept up to date from then on."""

    def _add(self, data: pb.Role) -> Role:
        role = self.cache.setdefault(data.id, Role(self._client, data.id))
        return role._patch(data)

    async def fetch(self) -> dict[str, Role]:
        found = await self._client._rpc.list_roles(self._ref)
        self.cache.clear()
        for role in found.items:
            self._add(role)
        return self.cache

    async def create(
        self,
        name: str,
        *,
        color: str | None = None,
        allow: Permissions | None = None,
        deny: Permissions | None = None,
    ) -> Role:
        request = pb.CreateRoleRequest(
            server_id=self._server.id,
            name=name,
            color=color,
            permissions_allow=bits(allow),
            permissions_deny=bits(deny),
        )
        return self._add(await self._client._rpc.create_role(request))


# ── Channels of a server ───────────────────────────────────────────────────


class Category(Structure):
    def __init__(self, client: Client, data: pb.Category) -> None:
        super().__init__(client)
        self.id = data.id
        self.server_id = data.server_id
        self._patch(data)

    def _patch(self, data: pb.Category) -> Category:
        self.name = data.name
        self.position = data.position
        return self

    def __repr__(self) -> str:
        return f"<Category {self.id} {self.name!r}>"

    async def rename(self, name: str) -> Category:
        request = pb.UpdateCategoryRequest(category_id=self.id, name=name)
        return self._patch(await self._client._rpc.update_category(request))

    async def delete(self) -> None:
        await self._client._rpc.delete_category(pb.CategoryRef(category_id=self.id))


class ServerCategories(_OfServer):
    def __init__(self, server: Server) -> None:
        super().__init__(server)
        self.cache: dict[str, Category] = {}
        """Filled by ``fetch()``, and kept up to date from then on."""

    def _add(self, data: pb.Category) -> Category:
        known = self.cache.get(data.id)
        if known:
            return known._patch(data)
        category = self.cache[data.id] = Category(self._client, data)
        return category

    async def fetch(self) -> dict[str, Category]:
        found = await self._client._rpc.list_categories(self._ref)
        self.cache.clear()
        for category in found.items:
            self._add(category)
        return self.cache

    async def create(self, name: str) -> Category:
        request = pb.CreateCategoryRequest(server_id=self._server.id, name=name)
        return self._add(await self._client._rpc.create_category(request))


class ServerChannels(_OfServer):
    @property
    def cache(self) -> dict[str, TextChannel]:
        """Every channel here that the bot can read."""
        channels = self._client.channels.cache.items()
        return {id: one for id, one in channels if one.server_id == self._server.id}

    async def fetch(self) -> dict[str, TextChannel]:
        found = await self._client._rpc.list_channels(self._ref)
        return {one.id: self._client._channel(one) for one in found.items}

    async def create(
        self, name: str, type: Literal["text", "voice"] | None = None, category: Ref | None = None
    ) -> TextChannel:
        request = pb.CreateChannelRequest(
            server_id=self._server.id, name=name, type=type, category_id=maybe_id(category)
        )
        return self._client._channel(await self._client._rpc.create_channel(request))

    async def set_order(self, channels: Sequence[Ref], category: Ref | None = None) -> None:
        """Puts the channels in this order, all of them in the same category or in none."""
        request = pb.ReorderRequest(
            server_id=self._server.id, ids=refs(channels), category_id=maybe_id(category)
        )
        await self._client._rpc.reorder_channels(request)


# ── The server ─────────────────────────────────────────────────────────────


class Commands:
    """Commands of one server, or the ones that work everywhere."""

    def __init__(self, client: Client, server_id: str | None = None) -> None:
        self._client = client
        self._server_id = server_id

    async def set(self, commands: Sequence[Command]) -> list[Command]:
        """Replaces them all."""
        request = pb.SetCommandsRequest(
            server_id=self._server_id, commands=[command_to_wire(one) for one in commands]
        )
        found = await self._client._rpc.set_commands(request)
        return [command_from_wire(one) for one in found.items]

    async def fetch(self) -> list[Command]:
        scope = pb.CommandScope(server_id=self._server_id)
        found = await self._client._rpc.list_commands(scope)
        return [command_from_wire(one) for one in found.items]


class ServerInvites(_OfServer):
    async def fetch(self) -> list[Invite]:
        found = await self._client._rpc.list_invites(self._ref)
        return [read(Invite, one) for one in found.items]

    async def create(
        self,
        *,
        max_uses: int | None = None,
        expires_in: float | timedelta | None = None,
        label: str | None = None,
    ) -> Invite:
        """``expires_in`` is in seconds."""
        request = pb.CreateInviteRequest(
            server_id=self._server.id,
            max_uses=max_uses,
            expires_in=None if expires_in is None else seconds_of(expires_in),
            label=label,
        )
        return read(Invite, await self._client._rpc.create_invite(request))

    async def delete(self, code: str) -> None:
        ref = pb.InviteRef(server_id=self._server.id, code=code)
        await self._client._rpc.delete_invite(ref)


class ServerEmojis(_OfServer):
    async def fetch(self) -> dict[str, Emoji]:
        """By shortcode. Give one to ``message.react()``."""
        found = await self._client._rpc.list_emojis(self._ref)
        return {one.shortcode: read(Emoji, one) for one in found.items}


class ServerOverrides(_OfServer):
    async def fetch(self) -> list[Override]:
        found = await self._client._rpc.list_overrides(self._ref)
        return [read(Override, one) for one in found.items]

    async def set(
        self,
        target_type: Literal["role", "user"],
        target: Ref,
        *,
        allow: Permissions = NOTHING,
        deny: Permissions = NOTHING,
        scope_type: Literal["server", "category", "channel"] = "server",
        scope: Ref | None = None,
    ) -> Override:
        """For the whole server, unless you name a channel or category as ``scope``."""
        request = pb.SetOverrideRequest(
            server_id=self._server.id,
            scope_type=scope_type,
            scope_id=maybe_id(scope),
            target_type=target_type,
            target_id=id_of(target),
            allow=bits(allow),
            deny=bits(deny),
        )
        return read(Override, await self._client._rpc.set_override(request))

    async def delete(self, override: Ref) -> None:
        ref = pb.OverrideRef(server_id=self._server.id, override_id=id_of(override))
        await self._client._rpc.delete_override(ref)


class MessagePage(list[Message]):
    """One page of results."""

    next: str | None = None
    """Give it as ``cursor`` for the next page. None when there are no more."""


class Server(Structure):
    def __init__(self, client: Client, data: pb.Server) -> None:
        super().__init__(client)
        self.id = data.id
        self._patch(data)
        self.channels = ServerChannels(self)
        self.categories = ServerCategories(self)
        self.members = ServerMembers(self)
        self.roles = ServerRoles(self)
        self.invites = ServerInvites(self)
        self.emojis = ServerEmojis(self)
        self.overrides = ServerOverrides(self)
        self.commands = Commands(client, data.id)

    def _patch(self, data: pb.Server) -> Server:
        self.name = data.name
        self.icon_url: str | None = maybe(data, "icon_url")
        self.banner_url: str | None = maybe(data, "banner_url")
        self.description: str | None = maybe(data, "description")
        self.owner_id = data.owner_id
        self.member_count = data.member_count
        self.created_at: datetime | None = when(data.created_at)
        return self

    def __repr__(self) -> str:
        return f"<Server {self.id} {self.name!r}>"

    def __str__(self) -> str:
        return self.name

    @property
    def voice_states(self) -> dict[str, VoiceState]:
        return self._client._voice_states_in(lambda state: state.server_id == self.id)

    async def edit(
        self,
        *,
        name: str | None = None,
        icon_url: str | None = None,
        banner_url: str | None = None,
        description: str | None = None,
    ) -> Server:
        request = pb.UpdateServerRequest(
            server_id=self.id,
            name=name,
            icon_url=icon_url,
            banner_url=banner_url,
            description=description,
        )
        return self._patch(await self._client._rpc.update_server(request))

    async def leave(self) -> None:
        await self._client._rpc.leave_server(pb.ServerRef(server_id=self.id))

    async def fetch_my_permissions(self) -> Permissions:
        """What the bot may do in the server as a whole."""
        request = pb.PermissionsRequest(server_id=self.id)
        found = await self._client._rpc.get_my_permissions(request)
        return permissions_of(found.permissions)

    async def search_messages(
        self,
        query: str,
        *,
        from_users: Sequence[Ref] = (),
        in_channels: Sequence[Ref] = (),
        mentions: Sequence[Ref] = (),
        has: Sequence[Literal["link", "image", "video", "audio", "file", "embed", "poll"]] = (),
        author: Literal["people", "bots"] | None = None,
        pinned: bool | None = None,
        since: datetime | None = None,
        until: datetime | None = None,
        order: Literal["newest", "oldest"] | None = None,
        limit: int | None = None,
        offset: int | None = None,
        cursor: str | None = None,
    ) -> MessagePage:
        """One page of results. Where you give several of something, any of them will do.

        ``cursor`` is the ``next`` of the results before. Unlike ``offset``, new messages don't
        move it.
        """
        request = pb.SearchMessagesRequest(
            server_id=self.id,
            query=query,
            sender_ids=refs(from_users),
            channel_ids=refs(in_channels),
            mentions=refs(mentions),
            has=has,
            author=author,
            pinned=pinned,
            since=maybe_time(since),
            until=maybe_time(until),
            order=order,
            limit=limit,
            offset=offset,
            cursor=cursor,
        )
        found = await self._client._rpc.search_messages(request)
        page = MessagePage(self._client._message(one) for one in found.items)
        page.next = maybe(found, "next")
        return page
