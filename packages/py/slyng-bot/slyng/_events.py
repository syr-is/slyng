# Made from packages/rust/slyng-bot-core by codegen/build.mjs.
# mypy: disable-error-code="performance-limit"
from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Awaitable, Callable
from typing import TYPE_CHECKING, Any, Final, Literal, ParamSpec, TypeAlias, overload

if TYPE_CHECKING:
    from .client import Client
    from .events import (
        DeletedCategory,
        DeletedMessage,
        GrantNews,
        PinChange,
        PollChange,
        ReactionChange,
        Reconnecting,
        Resumed,
        Typing,
        UserIdChange,
    )
    from .data import Presence
    from .interactions import AnyInteraction
    from .models import (
        Category,
        Member,
        Message,
        Role,
        Server,
        TextChannel,
        ThreadChannel,
        User,
        VoiceState,
    )

P = ParamSpec("P")
Listener: TypeAlias = Callable[P, Awaitable[object] | object]

EventName = Literal[
    "ready",
    "reconnecting",
    "resumed",
    "error",
    "message_create",
    "message_update",
    "message_delete",
    "message_reaction_add",
    "message_reaction_remove",
    "message_pin",
    "message_unpin",
    "poll_update",
    "typing_start",
    "thread_update",
    "interaction_create",
    "grant_ending",
    "grant_ended",
    "channel_create",
    "channel_update",
    "channel_delete",
    "category_create",
    "category_update",
    "category_delete",
    "role_create",
    "role_update",
    "role_delete",
    "member_join",
    "member_update",
    "member_leave",
    "presence_update",
    "user_update",
    "user_id_change",
    "voice_state_update",
    "server_create",
    "server_update",
    "server_delete",
    "invites_update",
    "emojis_update",
    "overrides_update",
]
EVENTS: Final[frozenset[str]] = frozenset(
    {
        "ready",
        "reconnecting",
        "resumed",
        "error",
        "message_create",
        "message_update",
        "message_delete",
        "message_reaction_add",
        "message_reaction_remove",
        "message_pin",
        "message_unpin",
        "poll_update",
        "typing_start",
        "thread_update",
        "interaction_create",
        "grant_ending",
        "grant_ended",
        "channel_create",
        "channel_update",
        "channel_delete",
        "category_create",
        "category_update",
        "category_delete",
        "role_create",
        "role_update",
        "role_delete",
        "member_join",
        "member_update",
        "member_leave",
        "presence_update",
        "user_update",
        "user_id_change",
        "voice_state_update",
        "server_create",
        "server_update",
        "server_delete",
        "invites_update",
        "emojis_update",
        "overrides_update",
    }
)


class TypedEvents(ABC):
    """The events of a client, and what a listener of each one gets."""

    @overload
    def on(
        self, event: Literal["ready"], /
    ) -> Callable[[Listener[[Client]]], Listener[[Client]]]: ...
    @overload
    def on(
        self, event: Literal["ready"], listener: Listener[[Client]], /
    ) -> Listener[[Client]]: ...
    @overload
    def on(
        self, event: Literal["reconnecting"], /
    ) -> Callable[[Listener[[Reconnecting]]], Listener[[Reconnecting]]]: ...
    @overload
    def on(
        self, event: Literal["reconnecting"], listener: Listener[[Reconnecting]], /
    ) -> Listener[[Reconnecting]]: ...
    @overload
    def on(
        self, event: Literal["resumed"], /
    ) -> Callable[[Listener[[Resumed]]], Listener[[Resumed]]]: ...
    @overload
    def on(
        self, event: Literal["resumed"], listener: Listener[[Resumed]], /
    ) -> Listener[[Resumed]]: ...
    @overload
    def on(
        self, event: Literal["error"], /
    ) -> Callable[[Listener[[Exception]]], Listener[[Exception]]]: ...
    @overload
    def on(
        self, event: Literal["error"], listener: Listener[[Exception]], /
    ) -> Listener[[Exception]]: ...
    @overload
    def on(
        self, event: Literal["message_create"], /
    ) -> Callable[[Listener[[Message]]], Listener[[Message]]]: ...
    @overload
    def on(
        self, event: Literal["message_create"], listener: Listener[[Message]], /
    ) -> Listener[[Message]]: ...
    @overload
    def on(
        self, event: Literal["message_update"], /
    ) -> Callable[[Listener[[Message | None, Message]]], Listener[[Message | None, Message]]]: ...
    @overload
    def on(
        self, event: Literal["message_update"], listener: Listener[[Message | None, Message]], /
    ) -> Listener[[Message | None, Message]]: ...
    @overload
    def on(
        self, event: Literal["message_delete"], /
    ) -> Callable[[Listener[[DeletedMessage]]], Listener[[DeletedMessage]]]: ...
    @overload
    def on(
        self, event: Literal["message_delete"], listener: Listener[[DeletedMessage]], /
    ) -> Listener[[DeletedMessage]]: ...
    @overload
    def on(
        self, event: Literal["message_reaction_add"], /
    ) -> Callable[[Listener[[ReactionChange, User]]], Listener[[ReactionChange, User]]]: ...
    @overload
    def on(
        self, event: Literal["message_reaction_add"], listener: Listener[[ReactionChange, User]], /
    ) -> Listener[[ReactionChange, User]]: ...
    @overload
    def on(
        self, event: Literal["message_reaction_remove"], /
    ) -> Callable[[Listener[[ReactionChange, User]]], Listener[[ReactionChange, User]]]: ...
    @overload
    def on(
        self, event: Literal["message_reaction_remove"], listener: Listener[[ReactionChange, User]], /
    ) -> Listener[[ReactionChange, User]]: ...
    @overload
    def on(
        self, event: Literal["message_pin"], /
    ) -> Callable[[Listener[[PinChange]]], Listener[[PinChange]]]: ...
    @overload
    def on(
        self, event: Literal["message_pin"], listener: Listener[[PinChange]], /
    ) -> Listener[[PinChange]]: ...
    @overload
    def on(
        self, event: Literal["message_unpin"], /
    ) -> Callable[[Listener[[PinChange]]], Listener[[PinChange]]]: ...
    @overload
    def on(
        self, event: Literal["message_unpin"], listener: Listener[[PinChange]], /
    ) -> Listener[[PinChange]]: ...
    @overload
    def on(
        self, event: Literal["poll_update"], /
    ) -> Callable[[Listener[[PollChange]]], Listener[[PollChange]]]: ...
    @overload
    def on(
        self, event: Literal["poll_update"], listener: Listener[[PollChange]], /
    ) -> Listener[[PollChange]]: ...
    @overload
    def on(
        self, event: Literal["typing_start"], /
    ) -> Callable[[Listener[[Typing]]], Listener[[Typing]]]: ...
    @overload
    def on(
        self, event: Literal["typing_start"], listener: Listener[[Typing]], /
    ) -> Listener[[Typing]]: ...
    @overload
    def on(
        self, event: Literal["thread_update"], /
    ) -> Callable[[Listener[[ThreadChannel | None, ThreadChannel]]], Listener[[ThreadChannel | None, ThreadChannel]]]: ...
    @overload
    def on(
        self, event: Literal["thread_update"], listener: Listener[[ThreadChannel | None, ThreadChannel]], /
    ) -> Listener[[ThreadChannel | None, ThreadChannel]]: ...
    @overload
    def on(
        self, event: Literal["interaction_create"], /
    ) -> Callable[[Listener[[AnyInteraction]]], Listener[[AnyInteraction]]]: ...
    @overload
    def on(
        self, event: Literal["interaction_create"], listener: Listener[[AnyInteraction]], /
    ) -> Listener[[AnyInteraction]]: ...
    @overload
    def on(
        self, event: Literal["grant_ending"], /
    ) -> Callable[[Listener[[GrantNews]]], Listener[[GrantNews]]]: ...
    @overload
    def on(
        self, event: Literal["grant_ending"], listener: Listener[[GrantNews]], /
    ) -> Listener[[GrantNews]]: ...
    @overload
    def on(
        self, event: Literal["grant_ended"], /
    ) -> Callable[[Listener[[GrantNews]]], Listener[[GrantNews]]]: ...
    @overload
    def on(
        self, event: Literal["grant_ended"], listener: Listener[[GrantNews]], /
    ) -> Listener[[GrantNews]]: ...
    @overload
    def on(
        self, event: Literal["channel_create"], /
    ) -> Callable[[Listener[[TextChannel]]], Listener[[TextChannel]]]: ...
    @overload
    def on(
        self, event: Literal["channel_create"], listener: Listener[[TextChannel]], /
    ) -> Listener[[TextChannel]]: ...
    @overload
    def on(
        self, event: Literal["channel_update"], /
    ) -> Callable[[Listener[[TextChannel | None, TextChannel]]], Listener[[TextChannel | None, TextChannel]]]: ...
    @overload
    def on(
        self, event: Literal["channel_update"], listener: Listener[[TextChannel | None, TextChannel]], /
    ) -> Listener[[TextChannel | None, TextChannel]]: ...
    @overload
    def on(
        self, event: Literal["channel_delete"], /
    ) -> Callable[[Listener[[TextChannel]]], Listener[[TextChannel]]]: ...
    @overload
    def on(
        self, event: Literal["channel_delete"], listener: Listener[[TextChannel]], /
    ) -> Listener[[TextChannel]]: ...
    @overload
    def on(
        self, event: Literal["category_create"], /
    ) -> Callable[[Listener[[Category]]], Listener[[Category]]]: ...
    @overload
    def on(
        self, event: Literal["category_create"], listener: Listener[[Category]], /
    ) -> Listener[[Category]]: ...
    @overload
    def on(
        self, event: Literal["category_update"], /
    ) -> Callable[[Listener[[Category | None, Category]]], Listener[[Category | None, Category]]]: ...
    @overload
    def on(
        self, event: Literal["category_update"], listener: Listener[[Category | None, Category]], /
    ) -> Listener[[Category | None, Category]]: ...
    @overload
    def on(
        self, event: Literal["category_delete"], /
    ) -> Callable[[Listener[[DeletedCategory]]], Listener[[DeletedCategory]]]: ...
    @overload
    def on(
        self, event: Literal["category_delete"], listener: Listener[[DeletedCategory]], /
    ) -> Listener[[DeletedCategory]]: ...
    @overload
    def on(
        self, event: Literal["role_create"], /
    ) -> Callable[[Listener[[Role]]], Listener[[Role]]]: ...
    @overload
    def on(
        self, event: Literal["role_create"], listener: Listener[[Role]], /
    ) -> Listener[[Role]]: ...
    @overload
    def on(
        self, event: Literal["role_update"], /
    ) -> Callable[[Listener[[Role | None, Role]]], Listener[[Role | None, Role]]]: ...
    @overload
    def on(
        self, event: Literal["role_update"], listener: Listener[[Role | None, Role]], /
    ) -> Listener[[Role | None, Role]]: ...
    @overload
    def on(
        self, event: Literal["role_delete"], /
    ) -> Callable[[Listener[[Role]]], Listener[[Role]]]: ...
    @overload
    def on(
        self, event: Literal["role_delete"], listener: Listener[[Role]], /
    ) -> Listener[[Role]]: ...
    @overload
    def on(
        self, event: Literal["member_join"], /
    ) -> Callable[[Listener[[Member]]], Listener[[Member]]]: ...
    @overload
    def on(
        self, event: Literal["member_join"], listener: Listener[[Member]], /
    ) -> Listener[[Member]]: ...
    @overload
    def on(
        self, event: Literal["member_update"], /
    ) -> Callable[[Listener[[Member | None, Member]]], Listener[[Member | None, Member]]]: ...
    @overload
    def on(
        self, event: Literal["member_update"], listener: Listener[[Member | None, Member]], /
    ) -> Listener[[Member | None, Member]]: ...
    @overload
    def on(
        self, event: Literal["member_leave"], /
    ) -> Callable[[Listener[[Member]]], Listener[[Member]]]: ...
    @overload
    def on(
        self, event: Literal["member_leave"], listener: Listener[[Member]], /
    ) -> Listener[[Member]]: ...
    @overload
    def on(
        self, event: Literal["presence_update"], /
    ) -> Callable[[Listener[[Presence | None, Presence]]], Listener[[Presence | None, Presence]]]: ...
    @overload
    def on(
        self, event: Literal["presence_update"], listener: Listener[[Presence | None, Presence]], /
    ) -> Listener[[Presence | None, Presence]]: ...
    @overload
    def on(
        self, event: Literal["user_update"], /
    ) -> Callable[[Listener[[User, User]]], Listener[[User, User]]]: ...
    @overload
    def on(
        self, event: Literal["user_update"], listener: Listener[[User, User]], /
    ) -> Listener[[User, User]]: ...
    @overload
    def on(
        self, event: Literal["user_id_change"], /
    ) -> Callable[[Listener[[UserIdChange]]], Listener[[UserIdChange]]]: ...
    @overload
    def on(
        self, event: Literal["user_id_change"], listener: Listener[[UserIdChange]], /
    ) -> Listener[[UserIdChange]]: ...
    @overload
    def on(
        self, event: Literal["voice_state_update"], /
    ) -> Callable[[Listener[[VoiceState | None, VoiceState]]], Listener[[VoiceState | None, VoiceState]]]: ...
    @overload
    def on(
        self, event: Literal["voice_state_update"], listener: Listener[[VoiceState | None, VoiceState]], /
    ) -> Listener[[VoiceState | None, VoiceState]]: ...
    @overload
    def on(
        self, event: Literal["server_create"], /
    ) -> Callable[[Listener[[Server]]], Listener[[Server]]]: ...
    @overload
    def on(
        self, event: Literal["server_create"], listener: Listener[[Server]], /
    ) -> Listener[[Server]]: ...
    @overload
    def on(
        self, event: Literal["server_update"], /
    ) -> Callable[[Listener[[Server | None, Server]]], Listener[[Server | None, Server]]]: ...
    @overload
    def on(
        self, event: Literal["server_update"], listener: Listener[[Server | None, Server]], /
    ) -> Listener[[Server | None, Server]]: ...
    @overload
    def on(
        self, event: Literal["server_delete"], /
    ) -> Callable[[Listener[[Server]]], Listener[[Server]]]: ...
    @overload
    def on(
        self, event: Literal["server_delete"], listener: Listener[[Server]], /
    ) -> Listener[[Server]]: ...
    @overload
    def on(
        self, event: Literal["invites_update"], /
    ) -> Callable[[Listener[[Server]]], Listener[[Server]]]: ...
    @overload
    def on(
        self, event: Literal["invites_update"], listener: Listener[[Server]], /
    ) -> Listener[[Server]]: ...
    @overload
    def on(
        self, event: Literal["emojis_update"], /
    ) -> Callable[[Listener[[Server]]], Listener[[Server]]]: ...
    @overload
    def on(
        self, event: Literal["emojis_update"], listener: Listener[[Server]], /
    ) -> Listener[[Server]]: ...
    @overload
    def on(
        self, event: Literal["overrides_update"], /
    ) -> Callable[[Listener[[Server]]], Listener[[Server]]]: ...
    @overload
    def on(
        self, event: Literal["overrides_update"], listener: Listener[[Server]], /
    ) -> Listener[[Server]]: ...
    def on(self, event: Any, listener: Any = None, /) -> Any:
        """Calls a function whenever something happens. Also a decorator: ``@client.on("ready")``.

        It can be async. If it fails, the event ``error`` hears of it, or the log without one.
        """
        return self._on(event, listener)

    @overload
    async def wait_for(
        self,
        event: Literal["ready"],
        *,
        check: Callable[[Client], bool] | None = None,
        timeout: float | None = None,
    ) -> Client: ...
    @overload
    async def wait_for(
        self,
        event: Literal["reconnecting"],
        *,
        check: Callable[[Reconnecting], bool] | None = None,
        timeout: float | None = None,
    ) -> Reconnecting: ...
    @overload
    async def wait_for(
        self,
        event: Literal["resumed"],
        *,
        check: Callable[[Resumed], bool] | None = None,
        timeout: float | None = None,
    ) -> Resumed: ...
    @overload
    async def wait_for(
        self,
        event: Literal["error"],
        *,
        check: Callable[[Exception], bool] | None = None,
        timeout: float | None = None,
    ) -> Exception: ...
    @overload
    async def wait_for(
        self,
        event: Literal["message_create"],
        *,
        check: Callable[[Message], bool] | None = None,
        timeout: float | None = None,
    ) -> Message: ...
    @overload
    async def wait_for(
        self,
        event: Literal["message_update"],
        *,
        check: Callable[[Message | None, Message], bool] | None = None,
        timeout: float | None = None,
    ) -> tuple[Message | None, Message]: ...
    @overload
    async def wait_for(
        self,
        event: Literal["message_delete"],
        *,
        check: Callable[[DeletedMessage], bool] | None = None,
        timeout: float | None = None,
    ) -> DeletedMessage: ...
    @overload
    async def wait_for(
        self,
        event: Literal["message_reaction_add"],
        *,
        check: Callable[[ReactionChange, User], bool] | None = None,
        timeout: float | None = None,
    ) -> tuple[ReactionChange, User]: ...
    @overload
    async def wait_for(
        self,
        event: Literal["message_reaction_remove"],
        *,
        check: Callable[[ReactionChange, User], bool] | None = None,
        timeout: float | None = None,
    ) -> tuple[ReactionChange, User]: ...
    @overload
    async def wait_for(
        self,
        event: Literal["message_pin"],
        *,
        check: Callable[[PinChange], bool] | None = None,
        timeout: float | None = None,
    ) -> PinChange: ...
    @overload
    async def wait_for(
        self,
        event: Literal["message_unpin"],
        *,
        check: Callable[[PinChange], bool] | None = None,
        timeout: float | None = None,
    ) -> PinChange: ...
    @overload
    async def wait_for(
        self,
        event: Literal["poll_update"],
        *,
        check: Callable[[PollChange], bool] | None = None,
        timeout: float | None = None,
    ) -> PollChange: ...
    @overload
    async def wait_for(
        self,
        event: Literal["typing_start"],
        *,
        check: Callable[[Typing], bool] | None = None,
        timeout: float | None = None,
    ) -> Typing: ...
    @overload
    async def wait_for(
        self,
        event: Literal["thread_update"],
        *,
        check: Callable[[ThreadChannel | None, ThreadChannel], bool] | None = None,
        timeout: float | None = None,
    ) -> tuple[ThreadChannel | None, ThreadChannel]: ...
    @overload
    async def wait_for(
        self,
        event: Literal["interaction_create"],
        *,
        check: Callable[[AnyInteraction], bool] | None = None,
        timeout: float | None = None,
    ) -> AnyInteraction: ...
    @overload
    async def wait_for(
        self,
        event: Literal["grant_ending"],
        *,
        check: Callable[[GrantNews], bool] | None = None,
        timeout: float | None = None,
    ) -> GrantNews: ...
    @overload
    async def wait_for(
        self,
        event: Literal["grant_ended"],
        *,
        check: Callable[[GrantNews], bool] | None = None,
        timeout: float | None = None,
    ) -> GrantNews: ...
    @overload
    async def wait_for(
        self,
        event: Literal["channel_create"],
        *,
        check: Callable[[TextChannel], bool] | None = None,
        timeout: float | None = None,
    ) -> TextChannel: ...
    @overload
    async def wait_for(
        self,
        event: Literal["channel_update"],
        *,
        check: Callable[[TextChannel | None, TextChannel], bool] | None = None,
        timeout: float | None = None,
    ) -> tuple[TextChannel | None, TextChannel]: ...
    @overload
    async def wait_for(
        self,
        event: Literal["channel_delete"],
        *,
        check: Callable[[TextChannel], bool] | None = None,
        timeout: float | None = None,
    ) -> TextChannel: ...
    @overload
    async def wait_for(
        self,
        event: Literal["category_create"],
        *,
        check: Callable[[Category], bool] | None = None,
        timeout: float | None = None,
    ) -> Category: ...
    @overload
    async def wait_for(
        self,
        event: Literal["category_update"],
        *,
        check: Callable[[Category | None, Category], bool] | None = None,
        timeout: float | None = None,
    ) -> tuple[Category | None, Category]: ...
    @overload
    async def wait_for(
        self,
        event: Literal["category_delete"],
        *,
        check: Callable[[DeletedCategory], bool] | None = None,
        timeout: float | None = None,
    ) -> DeletedCategory: ...
    @overload
    async def wait_for(
        self,
        event: Literal["role_create"],
        *,
        check: Callable[[Role], bool] | None = None,
        timeout: float | None = None,
    ) -> Role: ...
    @overload
    async def wait_for(
        self,
        event: Literal["role_update"],
        *,
        check: Callable[[Role | None, Role], bool] | None = None,
        timeout: float | None = None,
    ) -> tuple[Role | None, Role]: ...
    @overload
    async def wait_for(
        self,
        event: Literal["role_delete"],
        *,
        check: Callable[[Role], bool] | None = None,
        timeout: float | None = None,
    ) -> Role: ...
    @overload
    async def wait_for(
        self,
        event: Literal["member_join"],
        *,
        check: Callable[[Member], bool] | None = None,
        timeout: float | None = None,
    ) -> Member: ...
    @overload
    async def wait_for(
        self,
        event: Literal["member_update"],
        *,
        check: Callable[[Member | None, Member], bool] | None = None,
        timeout: float | None = None,
    ) -> tuple[Member | None, Member]: ...
    @overload
    async def wait_for(
        self,
        event: Literal["member_leave"],
        *,
        check: Callable[[Member], bool] | None = None,
        timeout: float | None = None,
    ) -> Member: ...
    @overload
    async def wait_for(
        self,
        event: Literal["presence_update"],
        *,
        check: Callable[[Presence | None, Presence], bool] | None = None,
        timeout: float | None = None,
    ) -> tuple[Presence | None, Presence]: ...
    @overload
    async def wait_for(
        self,
        event: Literal["user_update"],
        *,
        check: Callable[[User, User], bool] | None = None,
        timeout: float | None = None,
    ) -> tuple[User, User]: ...
    @overload
    async def wait_for(
        self,
        event: Literal["user_id_change"],
        *,
        check: Callable[[UserIdChange], bool] | None = None,
        timeout: float | None = None,
    ) -> UserIdChange: ...
    @overload
    async def wait_for(
        self,
        event: Literal["voice_state_update"],
        *,
        check: Callable[[VoiceState | None, VoiceState], bool] | None = None,
        timeout: float | None = None,
    ) -> tuple[VoiceState | None, VoiceState]: ...
    @overload
    async def wait_for(
        self,
        event: Literal["server_create"],
        *,
        check: Callable[[Server], bool] | None = None,
        timeout: float | None = None,
    ) -> Server: ...
    @overload
    async def wait_for(
        self,
        event: Literal["server_update"],
        *,
        check: Callable[[Server | None, Server], bool] | None = None,
        timeout: float | None = None,
    ) -> tuple[Server | None, Server]: ...
    @overload
    async def wait_for(
        self,
        event: Literal["server_delete"],
        *,
        check: Callable[[Server], bool] | None = None,
        timeout: float | None = None,
    ) -> Server: ...
    @overload
    async def wait_for(
        self,
        event: Literal["invites_update"],
        *,
        check: Callable[[Server], bool] | None = None,
        timeout: float | None = None,
    ) -> Server: ...
    @overload
    async def wait_for(
        self,
        event: Literal["emojis_update"],
        *,
        check: Callable[[Server], bool] | None = None,
        timeout: float | None = None,
    ) -> Server: ...
    @overload
    async def wait_for(
        self,
        event: Literal["overrides_update"],
        *,
        check: Callable[[Server], bool] | None = None,
        timeout: float | None = None,
    ) -> Server: ...
    async def wait_for(
        self, event: Any, *, check: Any = None, timeout: float | None = None
    ) -> Any:
        """What the next such event gives, or the next that passes ``check``.

        Raises ``TimeoutError`` after so many seconds, and a ``SlyngError`` when the client is
        closed.
        """
        return await self._wait_for(event, check, timeout)

    @abstractmethod
    def _on(self, event: str, listener: Callable[..., object] | None) -> object: ...
    @abstractmethod
    async def _wait_for(
        self, event: str, check: Callable[..., bool] | None, timeout: float | None
    ) -> object: ...
