# Made from packages/rust/slyng-bot-core by codegen/build.mjs.
from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Awaitable, Callable
from typing import TYPE_CHECKING, Any, Final, Literal, ParamSpec, TypeAlias, TypeVar, overload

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
    from .interactions import AnyInteraction
    from .models import (
        Category,
        Member,
        Message,
        Presence,
        Role,
        Server,
        TextChannel,
        ThreadChannel,
        User,
        VoiceState,
    )

P = ParamSpec("P")
F = TypeVar("F", bound=Callable[..., object])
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
    def on(self, event: Literal["ready"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["ready"], listener: Listener[[Client]], /
    ) -> Listener[[Client]]: ...
    @overload
    def on(self, event: Literal["reconnecting"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["reconnecting"], listener: Listener[[Reconnecting]], /
    ) -> Listener[[Reconnecting]]: ...
    @overload
    def on(self, event: Literal["resumed"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["resumed"], listener: Listener[[Resumed]], /
    ) -> Listener[[Resumed]]: ...
    @overload
    def on(self, event: Literal["error"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["error"], listener: Listener[[Exception]], /
    ) -> Listener[[Exception]]: ...
    @overload
    def on(self, event: Literal["message_create"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["message_create"], listener: Listener[[Message]], /
    ) -> Listener[[Message]]: ...
    @overload
    def on(self, event: Literal["message_update"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["message_update"], listener: Listener[[Message | None, Message]], /
    ) -> Listener[[Message | None, Message]]: ...
    @overload
    def on(self, event: Literal["message_delete"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["message_delete"], listener: Listener[[DeletedMessage]], /
    ) -> Listener[[DeletedMessage]]: ...
    @overload
    def on(self, event: Literal["message_reaction_add"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["message_reaction_add"], listener: Listener[[ReactionChange, User]], /
    ) -> Listener[[ReactionChange, User]]: ...
    @overload
    def on(self, event: Literal["message_reaction_remove"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["message_reaction_remove"], listener: Listener[[ReactionChange, User]], /
    ) -> Listener[[ReactionChange, User]]: ...
    @overload
    def on(self, event: Literal["message_pin"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["message_pin"], listener: Listener[[PinChange]], /
    ) -> Listener[[PinChange]]: ...
    @overload
    def on(self, event: Literal["message_unpin"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["message_unpin"], listener: Listener[[PinChange]], /
    ) -> Listener[[PinChange]]: ...
    @overload
    def on(self, event: Literal["poll_update"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["poll_update"], listener: Listener[[PollChange]], /
    ) -> Listener[[PollChange]]: ...
    @overload
    def on(self, event: Literal["typing_start"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["typing_start"], listener: Listener[[Typing]], /
    ) -> Listener[[Typing]]: ...
    @overload
    def on(self, event: Literal["thread_update"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["thread_update"], listener: Listener[[ThreadChannel | None, ThreadChannel]], /
    ) -> Listener[[ThreadChannel | None, ThreadChannel]]: ...
    @overload
    def on(self, event: Literal["interaction_create"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["interaction_create"], listener: Listener[[AnyInteraction]], /
    ) -> Listener[[AnyInteraction]]: ...
    @overload
    def on(self, event: Literal["grant_ending"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["grant_ending"], listener: Listener[[GrantNews]], /
    ) -> Listener[[GrantNews]]: ...
    @overload
    def on(self, event: Literal["grant_ended"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["grant_ended"], listener: Listener[[GrantNews]], /
    ) -> Listener[[GrantNews]]: ...
    @overload
    def on(self, event: Literal["channel_create"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["channel_create"], listener: Listener[[TextChannel]], /
    ) -> Listener[[TextChannel]]: ...
    @overload
    def on(self, event: Literal["channel_update"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["channel_update"], listener: Listener[[TextChannel | None, TextChannel]], /
    ) -> Listener[[TextChannel | None, TextChannel]]: ...
    @overload
    def on(self, event: Literal["channel_delete"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["channel_delete"], listener: Listener[[TextChannel]], /
    ) -> Listener[[TextChannel]]: ...
    @overload
    def on(self, event: Literal["category_create"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["category_create"], listener: Listener[[Category]], /
    ) -> Listener[[Category]]: ...
    @overload
    def on(self, event: Literal["category_update"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["category_update"], listener: Listener[[Category | None, Category]], /
    ) -> Listener[[Category | None, Category]]: ...
    @overload
    def on(self, event: Literal["category_delete"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["category_delete"], listener: Listener[[DeletedCategory]], /
    ) -> Listener[[DeletedCategory]]: ...
    @overload
    def on(self, event: Literal["role_create"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["role_create"], listener: Listener[[Role]], /
    ) -> Listener[[Role]]: ...
    @overload
    def on(self, event: Literal["role_update"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["role_update"], listener: Listener[[Role | None, Role]], /
    ) -> Listener[[Role | None, Role]]: ...
    @overload
    def on(self, event: Literal["role_delete"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["role_delete"], listener: Listener[[Role]], /
    ) -> Listener[[Role]]: ...
    @overload
    def on(self, event: Literal["member_join"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["member_join"], listener: Listener[[Member]], /
    ) -> Listener[[Member]]: ...
    @overload
    def on(self, event: Literal["member_update"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["member_update"], listener: Listener[[Member | None, Member]], /
    ) -> Listener[[Member | None, Member]]: ...
    @overload
    def on(self, event: Literal["member_leave"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["member_leave"], listener: Listener[[Member]], /
    ) -> Listener[[Member]]: ...
    @overload
    def on(self, event: Literal["presence_update"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["presence_update"], listener: Listener[[Presence | None, Presence]], /
    ) -> Listener[[Presence | None, Presence]]: ...
    @overload
    def on(self, event: Literal["user_update"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["user_update"], listener: Listener[[User, User]], /
    ) -> Listener[[User, User]]: ...
    @overload
    def on(self, event: Literal["user_id_change"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["user_id_change"], listener: Listener[[UserIdChange]], /
    ) -> Listener[[UserIdChange]]: ...
    @overload
    def on(self, event: Literal["voice_state_update"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["voice_state_update"], listener: Listener[[VoiceState | None, VoiceState]], /
    ) -> Listener[[VoiceState | None, VoiceState]]: ...
    @overload
    def on(self, event: Literal["server_create"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["server_create"], listener: Listener[[Server]], /
    ) -> Listener[[Server]]: ...
    @overload
    def on(self, event: Literal["server_update"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["server_update"], listener: Listener[[Server | None, Server]], /
    ) -> Listener[[Server | None, Server]]: ...
    @overload
    def on(self, event: Literal["server_delete"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["server_delete"], listener: Listener[[Server]], /
    ) -> Listener[[Server]]: ...
    @overload
    def on(self, event: Literal["invites_update"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["invites_update"], listener: Listener[[Server]], /
    ) -> Listener[[Server]]: ...
    @overload
    def on(self, event: Literal["emojis_update"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["emojis_update"], listener: Listener[[Server]], /
    ) -> Listener[[Server]]: ...
    @overload
    def on(self, event: Literal["overrides_update"], /) -> Callable[[F], F]: ...
    @overload
    def on(
        self, event: Literal["overrides_update"], listener: Listener[[Server]], /
    ) -> Listener[[Server]]: ...
    @abstractmethod
    def on(self, event: Any, listener: Any = None, /) -> Any: ...
