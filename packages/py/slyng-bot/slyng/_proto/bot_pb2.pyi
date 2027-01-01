from google.protobuf.internal import containers as _containers
from google.protobuf import descriptor as _descriptor
from google.protobuf import message as _message
from collections.abc import Iterable as _Iterable, Mapping as _Mapping
from typing import ClassVar as _ClassVar, Optional as _Optional, Union as _Union

DESCRIPTOR: _descriptor.FileDescriptor

class Empty(_message.Message):
    __slots__ = ()
    def __init__(self) -> None: ...

class ClientFrame(_message.Message):
    __slots__ = ("hello", "heartbeat", "presence", "typing", "voice")
    HELLO_FIELD_NUMBER: _ClassVar[int]
    HEARTBEAT_FIELD_NUMBER: _ClassVar[int]
    PRESENCE_FIELD_NUMBER: _ClassVar[int]
    TYPING_FIELD_NUMBER: _ClassVar[int]
    VOICE_FIELD_NUMBER: _ClassVar[int]
    hello: Hello
    heartbeat: Heartbeat
    presence: SetPresence
    typing: StartTyping
    voice: SetVoiceState
    def __init__(self, hello: _Optional[_Union[Hello, _Mapping[str, object]]] = ..., heartbeat: _Optional[_Union[Heartbeat, _Mapping[str, object]]] = ..., presence: _Optional[_Union[SetPresence, _Mapping[str, object]]] = ..., typing: _Optional[_Union[StartTyping, _Mapping[str, object]]] = ..., voice: _Optional[_Union[SetVoiceState, _Mapping[str, object]]] = ...) -> None: ...

class Hello(_message.Message):
    __slots__ = ("session_id", "last_sequence")
    SESSION_ID_FIELD_NUMBER: _ClassVar[int]
    LAST_SEQUENCE_FIELD_NUMBER: _ClassVar[int]
    session_id: str
    last_sequence: int
    def __init__(self, session_id: _Optional[str] = ..., last_sequence: _Optional[int] = ...) -> None: ...

class Heartbeat(_message.Message):
    __slots__ = ()
    def __init__(self) -> None: ...

class SetPresence(_message.Message):
    __slots__ = ("status", "custom_status", "custom_emoji")
    STATUS_FIELD_NUMBER: _ClassVar[int]
    CUSTOM_STATUS_FIELD_NUMBER: _ClassVar[int]
    CUSTOM_EMOJI_FIELD_NUMBER: _ClassVar[int]
    status: str
    custom_status: str
    custom_emoji: str
    def __init__(self, status: _Optional[str] = ..., custom_status: _Optional[str] = ..., custom_emoji: _Optional[str] = ...) -> None: ...

class StartTyping(_message.Message):
    __slots__ = ("channel_id",)
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    channel_id: str
    def __init__(self, channel_id: _Optional[str] = ...) -> None: ...

class SetVoiceState(_message.Message):
    __slots__ = ("channel_id", "self_mute", "self_deaf", "has_camera", "has_screen", "in_call")
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    SELF_MUTE_FIELD_NUMBER: _ClassVar[int]
    SELF_DEAF_FIELD_NUMBER: _ClassVar[int]
    HAS_CAMERA_FIELD_NUMBER: _ClassVar[int]
    HAS_SCREEN_FIELD_NUMBER: _ClassVar[int]
    IN_CALL_FIELD_NUMBER: _ClassVar[int]
    channel_id: str
    self_mute: bool
    self_deaf: bool
    has_camera: bool
    has_screen: bool
    in_call: bool
    def __init__(self, channel_id: _Optional[str] = ..., self_mute: _Optional[bool] = ..., self_deaf: _Optional[bool] = ..., has_camera: _Optional[bool] = ..., has_screen: _Optional[bool] = ..., in_call: _Optional[bool] = ...) -> None: ...

class ServerFrame(_message.Message):
    __slots__ = ("sequence", "ready", "heartbeat", "resumed", "disconnected", "message_create", "message_update", "message_delete", "reaction_add", "reaction_remove", "pin_add", "pin_remove", "poll_update", "typing_start", "thread_update", "channel_create", "channel_update", "channel_delete", "category_create", "category_update", "category_delete", "role_create", "role_update", "role_delete", "member_update", "member_remove", "presence_update", "user_update", "server_create", "server_update", "server_delete", "invites_update", "emojis_update", "overrides_update", "voice_state_update", "user_id_change", "interaction_create", "grant_update", "via_bot")
    SEQUENCE_FIELD_NUMBER: _ClassVar[int]
    READY_FIELD_NUMBER: _ClassVar[int]
    HEARTBEAT_FIELD_NUMBER: _ClassVar[int]
    RESUMED_FIELD_NUMBER: _ClassVar[int]
    DISCONNECTED_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_CREATE_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_UPDATE_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_DELETE_FIELD_NUMBER: _ClassVar[int]
    REACTION_ADD_FIELD_NUMBER: _ClassVar[int]
    REACTION_REMOVE_FIELD_NUMBER: _ClassVar[int]
    PIN_ADD_FIELD_NUMBER: _ClassVar[int]
    PIN_REMOVE_FIELD_NUMBER: _ClassVar[int]
    POLL_UPDATE_FIELD_NUMBER: _ClassVar[int]
    TYPING_START_FIELD_NUMBER: _ClassVar[int]
    THREAD_UPDATE_FIELD_NUMBER: _ClassVar[int]
    CHANNEL_CREATE_FIELD_NUMBER: _ClassVar[int]
    CHANNEL_UPDATE_FIELD_NUMBER: _ClassVar[int]
    CHANNEL_DELETE_FIELD_NUMBER: _ClassVar[int]
    CATEGORY_CREATE_FIELD_NUMBER: _ClassVar[int]
    CATEGORY_UPDATE_FIELD_NUMBER: _ClassVar[int]
    CATEGORY_DELETE_FIELD_NUMBER: _ClassVar[int]
    ROLE_CREATE_FIELD_NUMBER: _ClassVar[int]
    ROLE_UPDATE_FIELD_NUMBER: _ClassVar[int]
    ROLE_DELETE_FIELD_NUMBER: _ClassVar[int]
    MEMBER_UPDATE_FIELD_NUMBER: _ClassVar[int]
    MEMBER_REMOVE_FIELD_NUMBER: _ClassVar[int]
    PRESENCE_UPDATE_FIELD_NUMBER: _ClassVar[int]
    USER_UPDATE_FIELD_NUMBER: _ClassVar[int]
    SERVER_CREATE_FIELD_NUMBER: _ClassVar[int]
    SERVER_UPDATE_FIELD_NUMBER: _ClassVar[int]
    SERVER_DELETE_FIELD_NUMBER: _ClassVar[int]
    INVITES_UPDATE_FIELD_NUMBER: _ClassVar[int]
    EMOJIS_UPDATE_FIELD_NUMBER: _ClassVar[int]
    OVERRIDES_UPDATE_FIELD_NUMBER: _ClassVar[int]
    VOICE_STATE_UPDATE_FIELD_NUMBER: _ClassVar[int]
    USER_ID_CHANGE_FIELD_NUMBER: _ClassVar[int]
    INTERACTION_CREATE_FIELD_NUMBER: _ClassVar[int]
    GRANT_UPDATE_FIELD_NUMBER: _ClassVar[int]
    VIA_BOT_FIELD_NUMBER: _ClassVar[int]
    sequence: int
    ready: Ready
    heartbeat: Heartbeat
    resumed: Resumed
    disconnected: Disconnected
    message_create: Message
    message_update: Message
    message_delete: MessageRef
    reaction_add: ReactionEvent
    reaction_remove: ReactionEvent
    pin_add: PinEvent
    pin_remove: PinEvent
    poll_update: PollEvent
    typing_start: TypingEvent
    thread_update: ThreadEvent
    channel_create: Channel
    channel_update: Channel
    channel_delete: DeletedEvent
    category_create: Category
    category_update: Category
    category_delete: DeletedEvent
    role_create: Role
    role_update: Role
    role_delete: DeletedEvent
    member_update: Member
    member_remove: MemberRef
    presence_update: Presence
    user_update: UserRef
    server_create: Server
    server_update: Server
    server_delete: ServerRef
    invites_update: ServerRef
    emojis_update: ServerRef
    overrides_update: ServerRef
    voice_state_update: VoiceStateEvent
    user_id_change: UserIdChange
    interaction_create: Interaction
    grant_update: GrantUpdate
    via_bot: str
    def __init__(self, sequence: _Optional[int] = ..., ready: _Optional[_Union[Ready, _Mapping[str, object]]] = ..., heartbeat: _Optional[_Union[Heartbeat, _Mapping[str, object]]] = ..., resumed: _Optional[_Union[Resumed, _Mapping[str, object]]] = ..., disconnected: _Optional[_Union[Disconnected, _Mapping[str, object]]] = ..., message_create: _Optional[_Union[Message, _Mapping[str, object]]] = ..., message_update: _Optional[_Union[Message, _Mapping[str, object]]] = ..., message_delete: _Optional[_Union[MessageRef, _Mapping[str, object]]] = ..., reaction_add: _Optional[_Union[ReactionEvent, _Mapping[str, object]]] = ..., reaction_remove: _Optional[_Union[ReactionEvent, _Mapping[str, object]]] = ..., pin_add: _Optional[_Union[PinEvent, _Mapping[str, object]]] = ..., pin_remove: _Optional[_Union[PinEvent, _Mapping[str, object]]] = ..., poll_update: _Optional[_Union[PollEvent, _Mapping[str, object]]] = ..., typing_start: _Optional[_Union[TypingEvent, _Mapping[str, object]]] = ..., thread_update: _Optional[_Union[ThreadEvent, _Mapping[str, object]]] = ..., channel_create: _Optional[_Union[Channel, _Mapping[str, object]]] = ..., channel_update: _Optional[_Union[Channel, _Mapping[str, object]]] = ..., channel_delete: _Optional[_Union[DeletedEvent, _Mapping[str, object]]] = ..., category_create: _Optional[_Union[Category, _Mapping[str, object]]] = ..., category_update: _Optional[_Union[Category, _Mapping[str, object]]] = ..., category_delete: _Optional[_Union[DeletedEvent, _Mapping[str, object]]] = ..., role_create: _Optional[_Union[Role, _Mapping[str, object]]] = ..., role_update: _Optional[_Union[Role, _Mapping[str, object]]] = ..., role_delete: _Optional[_Union[DeletedEvent, _Mapping[str, object]]] = ..., member_update: _Optional[_Union[Member, _Mapping[str, object]]] = ..., member_remove: _Optional[_Union[MemberRef, _Mapping[str, object]]] = ..., presence_update: _Optional[_Union[Presence, _Mapping[str, object]]] = ..., user_update: _Optional[_Union[UserRef, _Mapping[str, object]]] = ..., server_create: _Optional[_Union[Server, _Mapping[str, object]]] = ..., server_update: _Optional[_Union[Server, _Mapping[str, object]]] = ..., server_delete: _Optional[_Union[ServerRef, _Mapping[str, object]]] = ..., invites_update: _Optional[_Union[ServerRef, _Mapping[str, object]]] = ..., emojis_update: _Optional[_Union[ServerRef, _Mapping[str, object]]] = ..., overrides_update: _Optional[_Union[ServerRef, _Mapping[str, object]]] = ..., voice_state_update: _Optional[_Union[VoiceStateEvent, _Mapping[str, object]]] = ..., user_id_change: _Optional[_Union[UserIdChange, _Mapping[str, object]]] = ..., interaction_create: _Optional[_Union[Interaction, _Mapping[str, object]]] = ..., grant_update: _Optional[_Union[GrantUpdate, _Mapping[str, object]]] = ..., via_bot: _Optional[str] = ...) -> None: ...

class Ready(_message.Message):
    __slots__ = ("session_id", "user", "servers", "channels", "presences", "voice_states", "environment")
    SESSION_ID_FIELD_NUMBER: _ClassVar[int]
    USER_FIELD_NUMBER: _ClassVar[int]
    SERVERS_FIELD_NUMBER: _ClassVar[int]
    CHANNELS_FIELD_NUMBER: _ClassVar[int]
    PRESENCES_FIELD_NUMBER: _ClassVar[int]
    VOICE_STATES_FIELD_NUMBER: _ClassVar[int]
    ENVIRONMENT_FIELD_NUMBER: _ClassVar[int]
    session_id: str
    user: User
    servers: _containers.RepeatedCompositeFieldContainer[Server]
    channels: _containers.RepeatedCompositeFieldContainer[Channel]
    presences: _containers.RepeatedCompositeFieldContainer[Presence]
    voice_states: _containers.RepeatedCompositeFieldContainer[VoiceState]
    environment: Environment
    def __init__(self, session_id: _Optional[str] = ..., user: _Optional[_Union[User, _Mapping[str, object]]] = ..., servers: _Optional[_Iterable[_Union[Server, _Mapping[str, object]]]] = ..., channels: _Optional[_Iterable[_Union[Channel, _Mapping[str, object]]]] = ..., presences: _Optional[_Iterable[_Union[Presence, _Mapping[str, object]]]] = ..., voice_states: _Optional[_Iterable[_Union[VoiceState, _Mapping[str, object]]]] = ..., environment: _Optional[_Union[Environment, _Mapping[str, object]]] = ...) -> None: ...

class Environment(_message.Message):
    __slots__ = ("kind", "sandbox_name")
    KIND_FIELD_NUMBER: _ClassVar[int]
    SANDBOX_NAME_FIELD_NUMBER: _ClassVar[int]
    kind: str
    sandbox_name: str
    def __init__(self, kind: _Optional[str] = ..., sandbox_name: _Optional[str] = ...) -> None: ...

class Resumed(_message.Message):
    __slots__ = ()
    def __init__(self) -> None: ...

class UserIdChange(_message.Message):
    __slots__ = ("to",)
    FROM_FIELD_NUMBER: _ClassVar[int]
    TO_FIELD_NUMBER: _ClassVar[int]
    to: str
    def __init__(self, to: _Optional[str] = ..., **kwargs: object) -> None: ...

class Disconnected(_message.Message):
    __slots__ = ("reason", "reconnect")
    REASON_FIELD_NUMBER: _ClassVar[int]
    RECONNECT_FIELD_NUMBER: _ClassVar[int]
    reason: str
    reconnect: bool
    def __init__(self, reason: _Optional[str] = ..., reconnect: _Optional[bool] = ...) -> None: ...

class ReactionEvent(_message.Message):
    __slots__ = ("channel_id", "message_id", "user_id", "value", "kind", "image_url")
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_ID_FIELD_NUMBER: _ClassVar[int]
    USER_ID_FIELD_NUMBER: _ClassVar[int]
    VALUE_FIELD_NUMBER: _ClassVar[int]
    KIND_FIELD_NUMBER: _ClassVar[int]
    IMAGE_URL_FIELD_NUMBER: _ClassVar[int]
    channel_id: str
    message_id: str
    user_id: str
    value: str
    kind: str
    image_url: str
    def __init__(self, channel_id: _Optional[str] = ..., message_id: _Optional[str] = ..., user_id: _Optional[str] = ..., value: _Optional[str] = ..., kind: _Optional[str] = ..., image_url: _Optional[str] = ...) -> None: ...

class PinEvent(_message.Message):
    __slots__ = ("channel_id", "message_id", "pinned_by", "pinned_at")
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_ID_FIELD_NUMBER: _ClassVar[int]
    PINNED_BY_FIELD_NUMBER: _ClassVar[int]
    PINNED_AT_FIELD_NUMBER: _ClassVar[int]
    channel_id: str
    message_id: str
    pinned_by: str
    pinned_at: str
    def __init__(self, channel_id: _Optional[str] = ..., message_id: _Optional[str] = ..., pinned_by: _Optional[str] = ..., pinned_at: _Optional[str] = ...) -> None: ...

class PollEvent(_message.Message):
    __slots__ = ("channel_id", "message_id", "poll_results", "ends_at")
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_ID_FIELD_NUMBER: _ClassVar[int]
    POLL_RESULTS_FIELD_NUMBER: _ClassVar[int]
    ENDS_AT_FIELD_NUMBER: _ClassVar[int]
    channel_id: str
    message_id: str
    poll_results: PollResults
    ends_at: str
    def __init__(self, channel_id: _Optional[str] = ..., message_id: _Optional[str] = ..., poll_results: _Optional[_Union[PollResults, _Mapping[str, object]]] = ..., ends_at: _Optional[str] = ...) -> None: ...

class TypingEvent(_message.Message):
    __slots__ = ("channel_id", "user_id")
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    USER_ID_FIELD_NUMBER: _ClassVar[int]
    channel_id: str
    user_id: str
    def __init__(self, channel_id: _Optional[str] = ..., user_id: _Optional[str] = ...) -> None: ...

class ThreadEvent(_message.Message):
    __slots__ = ("thread", "sender_id")
    THREAD_FIELD_NUMBER: _ClassVar[int]
    SENDER_ID_FIELD_NUMBER: _ClassVar[int]
    thread: Thread
    sender_id: str
    def __init__(self, thread: _Optional[_Union[Thread, _Mapping[str, object]]] = ..., sender_id: _Optional[str] = ...) -> None: ...

class DeletedEvent(_message.Message):
    __slots__ = ("id", "server_id")
    ID_FIELD_NUMBER: _ClassVar[int]
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    id: str
    server_id: str
    def __init__(self, id: _Optional[str] = ..., server_id: _Optional[str] = ...) -> None: ...

class VoiceStateEvent(_message.Message):
    __slots__ = ("action", "state")
    ACTION_FIELD_NUMBER: _ClassVar[int]
    STATE_FIELD_NUMBER: _ClassVar[int]
    action: str
    state: VoiceState
    def __init__(self, action: _Optional[str] = ..., state: _Optional[_Union[VoiceState, _Mapping[str, object]]] = ...) -> None: ...

class UserRef(_message.Message):
    __slots__ = ("user_id",)
    USER_ID_FIELD_NUMBER: _ClassVar[int]
    user_id: str
    def __init__(self, user_id: _Optional[str] = ...) -> None: ...

class ServerRef(_message.Message):
    __slots__ = ("server_id",)
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    def __init__(self, server_id: _Optional[str] = ...) -> None: ...

class ChannelRef(_message.Message):
    __slots__ = ("channel_id",)
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    channel_id: str
    def __init__(self, channel_id: _Optional[str] = ...) -> None: ...

class CategoryRef(_message.Message):
    __slots__ = ("category_id",)
    CATEGORY_ID_FIELD_NUMBER: _ClassVar[int]
    category_id: str
    def __init__(self, category_id: _Optional[str] = ...) -> None: ...

class RoleRef(_message.Message):
    __slots__ = ("role_id",)
    ROLE_ID_FIELD_NUMBER: _ClassVar[int]
    role_id: str
    def __init__(self, role_id: _Optional[str] = ...) -> None: ...

class MessageRef(_message.Message):
    __slots__ = ("channel_id", "message_id")
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_ID_FIELD_NUMBER: _ClassVar[int]
    channel_id: str
    message_id: str
    def __init__(self, channel_id: _Optional[str] = ..., message_id: _Optional[str] = ...) -> None: ...

class MemberRef(_message.Message):
    __slots__ = ("server_id", "user_id")
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    USER_ID_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    user_id: str
    def __init__(self, server_id: _Optional[str] = ..., user_id: _Optional[str] = ...) -> None: ...

class OverrideRef(_message.Message):
    __slots__ = ("server_id", "override_id")
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    OVERRIDE_ID_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    override_id: str
    def __init__(self, server_id: _Optional[str] = ..., override_id: _Optional[str] = ...) -> None: ...

class InviteRef(_message.Message):
    __slots__ = ("server_id", "code")
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    CODE_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    code: str
    def __init__(self, server_id: _Optional[str] = ..., code: _Optional[str] = ...) -> None: ...

class User(_message.Message):
    __slots__ = ("id", "username", "display_name", "avatar_url", "bio", "bot")
    ID_FIELD_NUMBER: _ClassVar[int]
    USERNAME_FIELD_NUMBER: _ClassVar[int]
    DISPLAY_NAME_FIELD_NUMBER: _ClassVar[int]
    AVATAR_URL_FIELD_NUMBER: _ClassVar[int]
    BIO_FIELD_NUMBER: _ClassVar[int]
    BOT_FIELD_NUMBER: _ClassVar[int]
    id: str
    username: str
    display_name: str
    avatar_url: str
    bio: str
    bot: bool
    def __init__(self, id: _Optional[str] = ..., username: _Optional[str] = ..., display_name: _Optional[str] = ..., avatar_url: _Optional[str] = ..., bio: _Optional[str] = ..., bot: _Optional[bool] = ...) -> None: ...

class Presence(_message.Message):
    __slots__ = ("user_id", "status", "custom_status", "custom_emoji")
    USER_ID_FIELD_NUMBER: _ClassVar[int]
    STATUS_FIELD_NUMBER: _ClassVar[int]
    CUSTOM_STATUS_FIELD_NUMBER: _ClassVar[int]
    CUSTOM_EMOJI_FIELD_NUMBER: _ClassVar[int]
    user_id: str
    status: str
    custom_status: str
    custom_emoji: str
    def __init__(self, user_id: _Optional[str] = ..., status: _Optional[str] = ..., custom_status: _Optional[str] = ..., custom_emoji: _Optional[str] = ...) -> None: ...

class Server(_message.Message):
    __slots__ = ("id", "name", "icon_url", "banner_url", "description", "owner_id", "member_count", "created_at")
    ID_FIELD_NUMBER: _ClassVar[int]
    NAME_FIELD_NUMBER: _ClassVar[int]
    ICON_URL_FIELD_NUMBER: _ClassVar[int]
    BANNER_URL_FIELD_NUMBER: _ClassVar[int]
    DESCRIPTION_FIELD_NUMBER: _ClassVar[int]
    OWNER_ID_FIELD_NUMBER: _ClassVar[int]
    MEMBER_COUNT_FIELD_NUMBER: _ClassVar[int]
    CREATED_AT_FIELD_NUMBER: _ClassVar[int]
    id: str
    name: str
    icon_url: str
    banner_url: str
    description: str
    owner_id: str
    member_count: int
    created_at: str
    def __init__(self, id: _Optional[str] = ..., name: _Optional[str] = ..., icon_url: _Optional[str] = ..., banner_url: _Optional[str] = ..., description: _Optional[str] = ..., owner_id: _Optional[str] = ..., member_count: _Optional[int] = ..., created_at: _Optional[str] = ...) -> None: ...

class ServerList(_message.Message):
    __slots__ = ("items",)
    ITEMS_FIELD_NUMBER: _ClassVar[int]
    items: _containers.RepeatedCompositeFieldContainer[Server]
    def __init__(self, items: _Optional[_Iterable[_Union[Server, _Mapping[str, object]]]] = ...) -> None: ...

class UpdateServerRequest(_message.Message):
    __slots__ = ("server_id", "name", "icon_url", "banner_url", "description")
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    NAME_FIELD_NUMBER: _ClassVar[int]
    ICON_URL_FIELD_NUMBER: _ClassVar[int]
    BANNER_URL_FIELD_NUMBER: _ClassVar[int]
    DESCRIPTION_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    name: str
    icon_url: str
    banner_url: str
    description: str
    def __init__(self, server_id: _Optional[str] = ..., name: _Optional[str] = ..., icon_url: _Optional[str] = ..., banner_url: _Optional[str] = ..., description: _Optional[str] = ...) -> None: ...

class Member(_message.Message):
    __slots__ = ("server_id", "user_id", "nickname", "role_ids", "joined_at", "timeout_until", "voice_muted", "voice_deafened")
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    USER_ID_FIELD_NUMBER: _ClassVar[int]
    NICKNAME_FIELD_NUMBER: _ClassVar[int]
    ROLE_IDS_FIELD_NUMBER: _ClassVar[int]
    JOINED_AT_FIELD_NUMBER: _ClassVar[int]
    TIMEOUT_UNTIL_FIELD_NUMBER: _ClassVar[int]
    VOICE_MUTED_FIELD_NUMBER: _ClassVar[int]
    VOICE_DEAFENED_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    user_id: str
    nickname: str
    role_ids: _containers.RepeatedScalarFieldContainer[str]
    joined_at: str
    timeout_until: str
    voice_muted: bool
    voice_deafened: bool
    def __init__(self, server_id: _Optional[str] = ..., user_id: _Optional[str] = ..., nickname: _Optional[str] = ..., role_ids: _Optional[_Iterable[str]] = ..., joined_at: _Optional[str] = ..., timeout_until: _Optional[str] = ..., voice_muted: _Optional[bool] = ..., voice_deafened: _Optional[bool] = ...) -> None: ...

class MemberList(_message.Message):
    __slots__ = ("items", "total")
    ITEMS_FIELD_NUMBER: _ClassVar[int]
    TOTAL_FIELD_NUMBER: _ClassVar[int]
    items: _containers.RepeatedCompositeFieldContainer[Member]
    total: int
    def __init__(self, items: _Optional[_Iterable[_Union[Member, _Mapping[str, object]]]] = ..., total: _Optional[int] = ...) -> None: ...

class ListMembersRequest(_message.Message):
    __slots__ = ("server_id", "limit", "offset", "query")
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    LIMIT_FIELD_NUMBER: _ClassVar[int]
    OFFSET_FIELD_NUMBER: _ClassVar[int]
    QUERY_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    limit: int
    offset: int
    query: str
    def __init__(self, server_id: _Optional[str] = ..., limit: _Optional[int] = ..., offset: _Optional[int] = ..., query: _Optional[str] = ...) -> None: ...

class MemberReasonRequest(_message.Message):
    __slots__ = ("server_id", "user_id", "reason")
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    USER_ID_FIELD_NUMBER: _ClassVar[int]
    REASON_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    user_id: str
    reason: str
    def __init__(self, server_id: _Optional[str] = ..., user_id: _Optional[str] = ..., reason: _Optional[str] = ...) -> None: ...

class BanMemberRequest(_message.Message):
    __slots__ = ("server_id", "user_id", "reason", "delete_seconds")
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    USER_ID_FIELD_NUMBER: _ClassVar[int]
    REASON_FIELD_NUMBER: _ClassVar[int]
    DELETE_SECONDS_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    user_id: str
    reason: str
    delete_seconds: int
    def __init__(self, server_id: _Optional[str] = ..., user_id: _Optional[str] = ..., reason: _Optional[str] = ..., delete_seconds: _Optional[int] = ...) -> None: ...

class TimeoutMemberRequest(_message.Message):
    __slots__ = ("server_id", "user_id", "seconds", "reason")
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    USER_ID_FIELD_NUMBER: _ClassVar[int]
    SECONDS_FIELD_NUMBER: _ClassVar[int]
    REASON_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    user_id: str
    seconds: int
    reason: str
    def __init__(self, server_id: _Optional[str] = ..., user_id: _Optional[str] = ..., seconds: _Optional[int] = ..., reason: _Optional[str] = ...) -> None: ...

class SetMemberVoiceRequest(_message.Message):
    __slots__ = ("server_id", "user_id", "on")
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    USER_ID_FIELD_NUMBER: _ClassVar[int]
    ON_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    user_id: str
    on: bool
    def __init__(self, server_id: _Optional[str] = ..., user_id: _Optional[str] = ..., on: _Optional[bool] = ...) -> None: ...

class Ban(_message.Message):
    __slots__ = ("user_id", "banned_by", "banned_at", "reason")
    USER_ID_FIELD_NUMBER: _ClassVar[int]
    BANNED_BY_FIELD_NUMBER: _ClassVar[int]
    BANNED_AT_FIELD_NUMBER: _ClassVar[int]
    REASON_FIELD_NUMBER: _ClassVar[int]
    user_id: str
    banned_by: str
    banned_at: str
    reason: str
    def __init__(self, user_id: _Optional[str] = ..., banned_by: _Optional[str] = ..., banned_at: _Optional[str] = ..., reason: _Optional[str] = ...) -> None: ...

class BanList(_message.Message):
    __slots__ = ("items", "total")
    ITEMS_FIELD_NUMBER: _ClassVar[int]
    TOTAL_FIELD_NUMBER: _ClassVar[int]
    items: _containers.RepeatedCompositeFieldContainer[Ban]
    total: int
    def __init__(self, items: _Optional[_Iterable[_Union[Ban, _Mapping[str, object]]]] = ..., total: _Optional[int] = ...) -> None: ...

class Channel(_message.Message):
    __slots__ = ("id", "type", "name", "topic", "server_id", "category_id", "position", "slow_mode_seconds", "last_message_at", "created_at", "other_user_id", "parent_id")
    ID_FIELD_NUMBER: _ClassVar[int]
    TYPE_FIELD_NUMBER: _ClassVar[int]
    NAME_FIELD_NUMBER: _ClassVar[int]
    TOPIC_FIELD_NUMBER: _ClassVar[int]
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    CATEGORY_ID_FIELD_NUMBER: _ClassVar[int]
    POSITION_FIELD_NUMBER: _ClassVar[int]
    SLOW_MODE_SECONDS_FIELD_NUMBER: _ClassVar[int]
    LAST_MESSAGE_AT_FIELD_NUMBER: _ClassVar[int]
    CREATED_AT_FIELD_NUMBER: _ClassVar[int]
    OTHER_USER_ID_FIELD_NUMBER: _ClassVar[int]
    PARENT_ID_FIELD_NUMBER: _ClassVar[int]
    id: str
    type: str
    name: str
    topic: str
    server_id: str
    category_id: str
    position: int
    slow_mode_seconds: int
    last_message_at: str
    created_at: str
    other_user_id: str
    parent_id: str
    def __init__(self, id: _Optional[str] = ..., type: _Optional[str] = ..., name: _Optional[str] = ..., topic: _Optional[str] = ..., server_id: _Optional[str] = ..., category_id: _Optional[str] = ..., position: _Optional[int] = ..., slow_mode_seconds: _Optional[int] = ..., last_message_at: _Optional[str] = ..., created_at: _Optional[str] = ..., other_user_id: _Optional[str] = ..., parent_id: _Optional[str] = ...) -> None: ...

class ChannelList(_message.Message):
    __slots__ = ("items",)
    ITEMS_FIELD_NUMBER: _ClassVar[int]
    items: _containers.RepeatedCompositeFieldContainer[Channel]
    def __init__(self, items: _Optional[_Iterable[_Union[Channel, _Mapping[str, object]]]] = ...) -> None: ...

class CreateChannelRequest(_message.Message):
    __slots__ = ("server_id", "name", "type", "category_id")
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    NAME_FIELD_NUMBER: _ClassVar[int]
    TYPE_FIELD_NUMBER: _ClassVar[int]
    CATEGORY_ID_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    name: str
    type: str
    category_id: str
    def __init__(self, server_id: _Optional[str] = ..., name: _Optional[str] = ..., type: _Optional[str] = ..., category_id: _Optional[str] = ...) -> None: ...

class UpdateChannelRequest(_message.Message):
    __slots__ = ("channel_id", "name", "topic", "category_id", "slow_mode_seconds")
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    NAME_FIELD_NUMBER: _ClassVar[int]
    TOPIC_FIELD_NUMBER: _ClassVar[int]
    CATEGORY_ID_FIELD_NUMBER: _ClassVar[int]
    SLOW_MODE_SECONDS_FIELD_NUMBER: _ClassVar[int]
    channel_id: str
    name: str
    topic: str
    category_id: str
    slow_mode_seconds: int
    def __init__(self, channel_id: _Optional[str] = ..., name: _Optional[str] = ..., topic: _Optional[str] = ..., category_id: _Optional[str] = ..., slow_mode_seconds: _Optional[int] = ...) -> None: ...

class ReorderRequest(_message.Message):
    __slots__ = ("server_id", "ids", "category_id")
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    IDS_FIELD_NUMBER: _ClassVar[int]
    CATEGORY_ID_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    ids: _containers.RepeatedScalarFieldContainer[str]
    category_id: str
    def __init__(self, server_id: _Optional[str] = ..., ids: _Optional[_Iterable[str]] = ..., category_id: _Optional[str] = ...) -> None: ...

class Category(_message.Message):
    __slots__ = ("id", "server_id", "name", "position")
    ID_FIELD_NUMBER: _ClassVar[int]
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    NAME_FIELD_NUMBER: _ClassVar[int]
    POSITION_FIELD_NUMBER: _ClassVar[int]
    id: str
    server_id: str
    name: str
    position: int
    def __init__(self, id: _Optional[str] = ..., server_id: _Optional[str] = ..., name: _Optional[str] = ..., position: _Optional[int] = ...) -> None: ...

class CategoryList(_message.Message):
    __slots__ = ("items",)
    ITEMS_FIELD_NUMBER: _ClassVar[int]
    items: _containers.RepeatedCompositeFieldContainer[Category]
    def __init__(self, items: _Optional[_Iterable[_Union[Category, _Mapping[str, object]]]] = ...) -> None: ...

class CreateCategoryRequest(_message.Message):
    __slots__ = ("server_id", "name")
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    NAME_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    name: str
    def __init__(self, server_id: _Optional[str] = ..., name: _Optional[str] = ...) -> None: ...

class UpdateCategoryRequest(_message.Message):
    __slots__ = ("category_id", "name")
    CATEGORY_ID_FIELD_NUMBER: _ClassVar[int]
    NAME_FIELD_NUMBER: _ClassVar[int]
    category_id: str
    name: str
    def __init__(self, category_id: _Optional[str] = ..., name: _Optional[str] = ...) -> None: ...

class Thread(_message.Message):
    __slots__ = ("id", "parent_id", "root_message_id", "name", "created_by", "message_count", "last_message_at", "active_until")
    ID_FIELD_NUMBER: _ClassVar[int]
    PARENT_ID_FIELD_NUMBER: _ClassVar[int]
    ROOT_MESSAGE_ID_FIELD_NUMBER: _ClassVar[int]
    NAME_FIELD_NUMBER: _ClassVar[int]
    CREATED_BY_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_COUNT_FIELD_NUMBER: _ClassVar[int]
    LAST_MESSAGE_AT_FIELD_NUMBER: _ClassVar[int]
    ACTIVE_UNTIL_FIELD_NUMBER: _ClassVar[int]
    id: str
    parent_id: str
    root_message_id: str
    name: str
    created_by: str
    message_count: int
    last_message_at: str
    active_until: str
    def __init__(self, id: _Optional[str] = ..., parent_id: _Optional[str] = ..., root_message_id: _Optional[str] = ..., name: _Optional[str] = ..., created_by: _Optional[str] = ..., message_count: _Optional[int] = ..., last_message_at: _Optional[str] = ..., active_until: _Optional[str] = ...) -> None: ...

class ThreadList(_message.Message):
    __slots__ = ("items",)
    ITEMS_FIELD_NUMBER: _ClassVar[int]
    items: _containers.RepeatedCompositeFieldContainer[Thread]
    def __init__(self, items: _Optional[_Iterable[_Union[Thread, _Mapping[str, object]]]] = ...) -> None: ...

class CreateThreadRequest(_message.Message):
    __slots__ = ("channel_id", "message_id", "name")
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_ID_FIELD_NUMBER: _ClassVar[int]
    NAME_FIELD_NUMBER: _ClassVar[int]
    channel_id: str
    message_id: str
    name: str
    def __init__(self, channel_id: _Optional[str] = ..., message_id: _Optional[str] = ..., name: _Optional[str] = ...) -> None: ...

class UpdateThreadRequest(_message.Message):
    __slots__ = ("thread_id", "name", "archived")
    THREAD_ID_FIELD_NUMBER: _ClassVar[int]
    NAME_FIELD_NUMBER: _ClassVar[int]
    ARCHIVED_FIELD_NUMBER: _ClassVar[int]
    thread_id: str
    name: str
    archived: bool
    def __init__(self, thread_id: _Optional[str] = ..., name: _Optional[str] = ..., archived: _Optional[bool] = ...) -> None: ...

class Message(_message.Message):
    __slots__ = ("id", "channel_id", "sender_id", "type", "content", "reply_to", "attachments", "embeds", "components", "reactions", "poll", "poll_results", "thread", "interaction", "pinned", "deleted", "ephemeral", "edited_at", "created_at", "mentions", "missing", "via_bot", "action_id")
    ID_FIELD_NUMBER: _ClassVar[int]
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    SENDER_ID_FIELD_NUMBER: _ClassVar[int]
    TYPE_FIELD_NUMBER: _ClassVar[int]
    CONTENT_FIELD_NUMBER: _ClassVar[int]
    REPLY_TO_FIELD_NUMBER: _ClassVar[int]
    ATTACHMENTS_FIELD_NUMBER: _ClassVar[int]
    EMBEDS_FIELD_NUMBER: _ClassVar[int]
    COMPONENTS_FIELD_NUMBER: _ClassVar[int]
    REACTIONS_FIELD_NUMBER: _ClassVar[int]
    POLL_FIELD_NUMBER: _ClassVar[int]
    POLL_RESULTS_FIELD_NUMBER: _ClassVar[int]
    THREAD_FIELD_NUMBER: _ClassVar[int]
    INTERACTION_FIELD_NUMBER: _ClassVar[int]
    PINNED_FIELD_NUMBER: _ClassVar[int]
    DELETED_FIELD_NUMBER: _ClassVar[int]
    EPHEMERAL_FIELD_NUMBER: _ClassVar[int]
    EDITED_AT_FIELD_NUMBER: _ClassVar[int]
    CREATED_AT_FIELD_NUMBER: _ClassVar[int]
    MENTIONS_FIELD_NUMBER: _ClassVar[int]
    MISSING_FIELD_NUMBER: _ClassVar[int]
    VIA_BOT_FIELD_NUMBER: _ClassVar[int]
    ACTION_ID_FIELD_NUMBER: _ClassVar[int]
    id: str
    channel_id: str
    sender_id: str
    type: str
    content: str
    reply_to: _containers.RepeatedScalarFieldContainer[str]
    attachments: _containers.RepeatedCompositeFieldContainer[Attachment]
    embeds: _containers.RepeatedCompositeFieldContainer[Embed]
    components: _containers.RepeatedCompositeFieldContainer[ComponentRow]
    reactions: _containers.RepeatedCompositeFieldContainer[Reaction]
    poll: Poll
    poll_results: PollResults
    thread: Thread
    interaction: MessageInteraction
    pinned: bool
    deleted: bool
    ephemeral: bool
    edited_at: str
    created_at: str
    mentions: _containers.RepeatedScalarFieldContainer[str]
    missing: str
    via_bot: str
    action_id: str
    def __init__(self, id: _Optional[str] = ..., channel_id: _Optional[str] = ..., sender_id: _Optional[str] = ..., type: _Optional[str] = ..., content: _Optional[str] = ..., reply_to: _Optional[_Iterable[str]] = ..., attachments: _Optional[_Iterable[_Union[Attachment, _Mapping[str, object]]]] = ..., embeds: _Optional[_Iterable[_Union[Embed, _Mapping[str, object]]]] = ..., components: _Optional[_Iterable[_Union[ComponentRow, _Mapping[str, object]]]] = ..., reactions: _Optional[_Iterable[_Union[Reaction, _Mapping[str, object]]]] = ..., poll: _Optional[_Union[Poll, _Mapping[str, object]]] = ..., poll_results: _Optional[_Union[PollResults, _Mapping[str, object]]] = ..., thread: _Optional[_Union[Thread, _Mapping[str, object]]] = ..., interaction: _Optional[_Union[MessageInteraction, _Mapping[str, object]]] = ..., pinned: _Optional[bool] = ..., deleted: _Optional[bool] = ..., ephemeral: _Optional[bool] = ..., edited_at: _Optional[str] = ..., created_at: _Optional[str] = ..., mentions: _Optional[_Iterable[str]] = ..., missing: _Optional[str] = ..., via_bot: _Optional[str] = ..., action_id: _Optional[str] = ...) -> None: ...

class MessageList(_message.Message):
    __slots__ = ("items", "next")
    ITEMS_FIELD_NUMBER: _ClassVar[int]
    NEXT_FIELD_NUMBER: _ClassVar[int]
    items: _containers.RepeatedCompositeFieldContainer[Message]
    next: str
    def __init__(self, items: _Optional[_Iterable[_Union[Message, _Mapping[str, object]]]] = ..., next: _Optional[str] = ...) -> None: ...

class MessageInteraction(_message.Message):
    __slots__ = ("id", "name", "user_id")
    ID_FIELD_NUMBER: _ClassVar[int]
    NAME_FIELD_NUMBER: _ClassVar[int]
    USER_ID_FIELD_NUMBER: _ClassVar[int]
    id: str
    name: str
    user_id: str
    def __init__(self, id: _Optional[str] = ..., name: _Optional[str] = ..., user_id: _Optional[str] = ...) -> None: ...

class Attachment(_message.Message):
    __slots__ = ("url", "filename", "mime_type", "size", "width", "height")
    URL_FIELD_NUMBER: _ClassVar[int]
    FILENAME_FIELD_NUMBER: _ClassVar[int]
    MIME_TYPE_FIELD_NUMBER: _ClassVar[int]
    SIZE_FIELD_NUMBER: _ClassVar[int]
    WIDTH_FIELD_NUMBER: _ClassVar[int]
    HEIGHT_FIELD_NUMBER: _ClassVar[int]
    url: str
    filename: str
    mime_type: str
    size: int
    width: int
    height: int
    def __init__(self, url: _Optional[str] = ..., filename: _Optional[str] = ..., mime_type: _Optional[str] = ..., size: _Optional[int] = ..., width: _Optional[int] = ..., height: _Optional[int] = ...) -> None: ...

class Embed(_message.Message):
    __slots__ = ("title", "description", "url", "color", "thumbnail_url", "image_url", "author_name", "author_icon_url", "footer", "timestamp", "fields", "site_name", "embed_url")
    TITLE_FIELD_NUMBER: _ClassVar[int]
    DESCRIPTION_FIELD_NUMBER: _ClassVar[int]
    URL_FIELD_NUMBER: _ClassVar[int]
    COLOR_FIELD_NUMBER: _ClassVar[int]
    THUMBNAIL_URL_FIELD_NUMBER: _ClassVar[int]
    IMAGE_URL_FIELD_NUMBER: _ClassVar[int]
    AUTHOR_NAME_FIELD_NUMBER: _ClassVar[int]
    AUTHOR_ICON_URL_FIELD_NUMBER: _ClassVar[int]
    FOOTER_FIELD_NUMBER: _ClassVar[int]
    TIMESTAMP_FIELD_NUMBER: _ClassVar[int]
    FIELDS_FIELD_NUMBER: _ClassVar[int]
    SITE_NAME_FIELD_NUMBER: _ClassVar[int]
    EMBED_URL_FIELD_NUMBER: _ClassVar[int]
    title: str
    description: str
    url: str
    color: str
    thumbnail_url: str
    image_url: str
    author_name: str
    author_icon_url: str
    footer: str
    timestamp: str
    fields: _containers.RepeatedCompositeFieldContainer[EmbedField]
    site_name: str
    embed_url: str
    def __init__(self, title: _Optional[str] = ..., description: _Optional[str] = ..., url: _Optional[str] = ..., color: _Optional[str] = ..., thumbnail_url: _Optional[str] = ..., image_url: _Optional[str] = ..., author_name: _Optional[str] = ..., author_icon_url: _Optional[str] = ..., footer: _Optional[str] = ..., timestamp: _Optional[str] = ..., fields: _Optional[_Iterable[_Union[EmbedField, _Mapping[str, object]]]] = ..., site_name: _Optional[str] = ..., embed_url: _Optional[str] = ...) -> None: ...

class EmbedField(_message.Message):
    __slots__ = ("name", "value", "inline")
    NAME_FIELD_NUMBER: _ClassVar[int]
    VALUE_FIELD_NUMBER: _ClassVar[int]
    INLINE_FIELD_NUMBER: _ClassVar[int]
    name: str
    value: str
    inline: bool
    def __init__(self, name: _Optional[str] = ..., value: _Optional[str] = ..., inline: _Optional[bool] = ...) -> None: ...

class Reaction(_message.Message):
    __slots__ = ("value", "count", "me", "kind", "image_url")
    VALUE_FIELD_NUMBER: _ClassVar[int]
    COUNT_FIELD_NUMBER: _ClassVar[int]
    ME_FIELD_NUMBER: _ClassVar[int]
    KIND_FIELD_NUMBER: _ClassVar[int]
    IMAGE_URL_FIELD_NUMBER: _ClassVar[int]
    value: str
    count: int
    me: bool
    kind: str
    image_url: str
    def __init__(self, value: _Optional[str] = ..., count: _Optional[int] = ..., me: _Optional[bool] = ..., kind: _Optional[str] = ..., image_url: _Optional[str] = ...) -> None: ...

class ListMessagesRequest(_message.Message):
    __slots__ = ("channel_id", "limit", "before", "after")
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    LIMIT_FIELD_NUMBER: _ClassVar[int]
    BEFORE_FIELD_NUMBER: _ClassVar[int]
    AFTER_FIELD_NUMBER: _ClassVar[int]
    channel_id: str
    limit: int
    before: str
    after: str
    def __init__(self, channel_id: _Optional[str] = ..., limit: _Optional[int] = ..., before: _Optional[str] = ..., after: _Optional[str] = ...) -> None: ...

class SearchMessagesRequest(_message.Message):
    __slots__ = ("server_id", "query", "limit", "offset", "sender_ids", "channel_ids", "mentions", "has", "author", "pinned", "since", "until", "order", "cursor")
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    QUERY_FIELD_NUMBER: _ClassVar[int]
    LIMIT_FIELD_NUMBER: _ClassVar[int]
    OFFSET_FIELD_NUMBER: _ClassVar[int]
    SENDER_IDS_FIELD_NUMBER: _ClassVar[int]
    CHANNEL_IDS_FIELD_NUMBER: _ClassVar[int]
    MENTIONS_FIELD_NUMBER: _ClassVar[int]
    HAS_FIELD_NUMBER: _ClassVar[int]
    AUTHOR_FIELD_NUMBER: _ClassVar[int]
    PINNED_FIELD_NUMBER: _ClassVar[int]
    SINCE_FIELD_NUMBER: _ClassVar[int]
    UNTIL_FIELD_NUMBER: _ClassVar[int]
    ORDER_FIELD_NUMBER: _ClassVar[int]
    CURSOR_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    query: str
    limit: int
    offset: int
    sender_ids: _containers.RepeatedScalarFieldContainer[str]
    channel_ids: _containers.RepeatedScalarFieldContainer[str]
    mentions: _containers.RepeatedScalarFieldContainer[str]
    has: _containers.RepeatedScalarFieldContainer[str]
    author: str
    pinned: bool
    since: str
    until: str
    order: str
    cursor: str
    def __init__(self, server_id: _Optional[str] = ..., query: _Optional[str] = ..., limit: _Optional[int] = ..., offset: _Optional[int] = ..., sender_ids: _Optional[_Iterable[str]] = ..., channel_ids: _Optional[_Iterable[str]] = ..., mentions: _Optional[_Iterable[str]] = ..., has: _Optional[_Iterable[str]] = ..., author: _Optional[str] = ..., pinned: _Optional[bool] = ..., since: _Optional[str] = ..., until: _Optional[str] = ..., order: _Optional[str] = ..., cursor: _Optional[str] = ...) -> None: ...

class SendMessageRequest(_message.Message):
    __slots__ = ("channel_id", "body")
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    BODY_FIELD_NUMBER: _ClassVar[int]
    channel_id: str
    body: MessageBody
    def __init__(self, channel_id: _Optional[str] = ..., body: _Optional[_Union[MessageBody, _Mapping[str, object]]] = ...) -> None: ...

class MessageBody(_message.Message):
    __slots__ = ("content", "reply_to", "attachments", "embeds", "components", "clear_embeds", "clear_components")
    CONTENT_FIELD_NUMBER: _ClassVar[int]
    REPLY_TO_FIELD_NUMBER: _ClassVar[int]
    ATTACHMENTS_FIELD_NUMBER: _ClassVar[int]
    EMBEDS_FIELD_NUMBER: _ClassVar[int]
    COMPONENTS_FIELD_NUMBER: _ClassVar[int]
    CLEAR_EMBEDS_FIELD_NUMBER: _ClassVar[int]
    CLEAR_COMPONENTS_FIELD_NUMBER: _ClassVar[int]
    content: str
    reply_to: _containers.RepeatedScalarFieldContainer[str]
    attachments: _containers.RepeatedCompositeFieldContainer[Attachment]
    embeds: _containers.RepeatedCompositeFieldContainer[Embed]
    components: _containers.RepeatedCompositeFieldContainer[ComponentRow]
    clear_embeds: bool
    clear_components: bool
    def __init__(self, content: _Optional[str] = ..., reply_to: _Optional[_Iterable[str]] = ..., attachments: _Optional[_Iterable[_Union[Attachment, _Mapping[str, object]]]] = ..., embeds: _Optional[_Iterable[_Union[Embed, _Mapping[str, object]]]] = ..., components: _Optional[_Iterable[_Union[ComponentRow, _Mapping[str, object]]]] = ..., clear_embeds: _Optional[bool] = ..., clear_components: _Optional[bool] = ...) -> None: ...

class EditMessageRequest(_message.Message):
    __slots__ = ("channel_id", "message_id", "content", "embeds", "components", "clear_embeds", "clear_components")
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_ID_FIELD_NUMBER: _ClassVar[int]
    CONTENT_FIELD_NUMBER: _ClassVar[int]
    EMBEDS_FIELD_NUMBER: _ClassVar[int]
    COMPONENTS_FIELD_NUMBER: _ClassVar[int]
    CLEAR_EMBEDS_FIELD_NUMBER: _ClassVar[int]
    CLEAR_COMPONENTS_FIELD_NUMBER: _ClassVar[int]
    channel_id: str
    message_id: str
    content: str
    embeds: _containers.RepeatedCompositeFieldContainer[Embed]
    components: _containers.RepeatedCompositeFieldContainer[ComponentRow]
    clear_embeds: bool
    clear_components: bool
    def __init__(self, channel_id: _Optional[str] = ..., message_id: _Optional[str] = ..., content: _Optional[str] = ..., embeds: _Optional[_Iterable[_Union[Embed, _Mapping[str, object]]]] = ..., components: _Optional[_Iterable[_Union[ComponentRow, _Mapping[str, object]]]] = ..., clear_embeds: _Optional[bool] = ..., clear_components: _Optional[bool] = ...) -> None: ...

class PurgeMessagesRequest(_message.Message):
    __slots__ = ("server_id", "user_id", "seconds")
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    USER_ID_FIELD_NUMBER: _ClassVar[int]
    SECONDS_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    user_id: str
    seconds: int
    def __init__(self, server_id: _Optional[str] = ..., user_id: _Optional[str] = ..., seconds: _Optional[int] = ...) -> None: ...

class ReactionRequest(_message.Message):
    __slots__ = ("channel_id", "message_id", "value", "kind", "image_url")
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_ID_FIELD_NUMBER: _ClassVar[int]
    VALUE_FIELD_NUMBER: _ClassVar[int]
    KIND_FIELD_NUMBER: _ClassVar[int]
    IMAGE_URL_FIELD_NUMBER: _ClassVar[int]
    channel_id: str
    message_id: str
    value: str
    kind: str
    image_url: str
    def __init__(self, channel_id: _Optional[str] = ..., message_id: _Optional[str] = ..., value: _Optional[str] = ..., kind: _Optional[str] = ..., image_url: _Optional[str] = ...) -> None: ...

class Poll(_message.Message):
    __slots__ = ("question", "options", "multiple", "anonymous", "ends_at")
    QUESTION_FIELD_NUMBER: _ClassVar[int]
    OPTIONS_FIELD_NUMBER: _ClassVar[int]
    MULTIPLE_FIELD_NUMBER: _ClassVar[int]
    ANONYMOUS_FIELD_NUMBER: _ClassVar[int]
    ENDS_AT_FIELD_NUMBER: _ClassVar[int]
    question: str
    options: _containers.RepeatedCompositeFieldContainer[PollOption]
    multiple: bool
    anonymous: bool
    ends_at: str
    def __init__(self, question: _Optional[str] = ..., options: _Optional[_Iterable[_Union[PollOption, _Mapping[str, object]]]] = ..., multiple: _Optional[bool] = ..., anonymous: _Optional[bool] = ..., ends_at: _Optional[str] = ...) -> None: ...

class PollOption(_message.Message):
    __slots__ = ("id", "text")
    ID_FIELD_NUMBER: _ClassVar[int]
    TEXT_FIELD_NUMBER: _ClassVar[int]
    id: str
    text: str
    def __init__(self, id: _Optional[str] = ..., text: _Optional[str] = ...) -> None: ...

class PollResults(_message.Message):
    __slots__ = ("counts", "voters")
    COUNTS_FIELD_NUMBER: _ClassVar[int]
    VOTERS_FIELD_NUMBER: _ClassVar[int]
    counts: _containers.RepeatedCompositeFieldContainer[PollCount]
    voters: int
    def __init__(self, counts: _Optional[_Iterable[_Union[PollCount, _Mapping[str, object]]]] = ..., voters: _Optional[int] = ...) -> None: ...

class PollCount(_message.Message):
    __slots__ = ("option", "count")
    OPTION_FIELD_NUMBER: _ClassVar[int]
    COUNT_FIELD_NUMBER: _ClassVar[int]
    option: str
    count: int
    def __init__(self, option: _Optional[str] = ..., count: _Optional[int] = ...) -> None: ...

class CreatePollRequest(_message.Message):
    __slots__ = ("channel_id", "question", "options", "multiple", "anonymous", "hours")
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    QUESTION_FIELD_NUMBER: _ClassVar[int]
    OPTIONS_FIELD_NUMBER: _ClassVar[int]
    MULTIPLE_FIELD_NUMBER: _ClassVar[int]
    ANONYMOUS_FIELD_NUMBER: _ClassVar[int]
    HOURS_FIELD_NUMBER: _ClassVar[int]
    channel_id: str
    question: str
    options: _containers.RepeatedScalarFieldContainer[str]
    multiple: bool
    anonymous: bool
    hours: int
    def __init__(self, channel_id: _Optional[str] = ..., question: _Optional[str] = ..., options: _Optional[_Iterable[str]] = ..., multiple: _Optional[bool] = ..., anonymous: _Optional[bool] = ..., hours: _Optional[int] = ...) -> None: ...

class ListPollVotersRequest(_message.Message):
    __slots__ = ("channel_id", "message_id", "option", "limit", "offset")
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_ID_FIELD_NUMBER: _ClassVar[int]
    OPTION_FIELD_NUMBER: _ClassVar[int]
    LIMIT_FIELD_NUMBER: _ClassVar[int]
    OFFSET_FIELD_NUMBER: _ClassVar[int]
    channel_id: str
    message_id: str
    option: str
    limit: int
    offset: int
    def __init__(self, channel_id: _Optional[str] = ..., message_id: _Optional[str] = ..., option: _Optional[str] = ..., limit: _Optional[int] = ..., offset: _Optional[int] = ...) -> None: ...

class VotePollRequest(_message.Message):
    __slots__ = ("channel_id", "message_id", "options")
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_ID_FIELD_NUMBER: _ClassVar[int]
    OPTIONS_FIELD_NUMBER: _ClassVar[int]
    channel_id: str
    message_id: str
    options: _containers.RepeatedScalarFieldContainer[str]
    def __init__(self, channel_id: _Optional[str] = ..., message_id: _Optional[str] = ..., options: _Optional[_Iterable[str]] = ...) -> None: ...

class PollVoter(_message.Message):
    __slots__ = ("user_id", "created_at")
    USER_ID_FIELD_NUMBER: _ClassVar[int]
    CREATED_AT_FIELD_NUMBER: _ClassVar[int]
    user_id: str
    created_at: str
    def __init__(self, user_id: _Optional[str] = ..., created_at: _Optional[str] = ...) -> None: ...

class PollVoterList(_message.Message):
    __slots__ = ("items", "total")
    ITEMS_FIELD_NUMBER: _ClassVar[int]
    TOTAL_FIELD_NUMBER: _ClassVar[int]
    items: _containers.RepeatedCompositeFieldContainer[PollVoter]
    total: int
    def __init__(self, items: _Optional[_Iterable[_Union[PollVoter, _Mapping[str, object]]]] = ..., total: _Optional[int] = ...) -> None: ...

class StartUploadRequest(_message.Message):
    __slots__ = ("filename", "mime_type", "size", "channel_id")
    FILENAME_FIELD_NUMBER: _ClassVar[int]
    MIME_TYPE_FIELD_NUMBER: _ClassVar[int]
    SIZE_FIELD_NUMBER: _ClassVar[int]
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    filename: str
    mime_type: str
    size: int
    channel_id: str
    def __init__(self, filename: _Optional[str] = ..., mime_type: _Optional[str] = ..., size: _Optional[int] = ..., channel_id: _Optional[str] = ...) -> None: ...

class StartUploadResponse(_message.Message):
    __slots__ = ("upload_id", "signed_url", "final_url", "max_bytes")
    UPLOAD_ID_FIELD_NUMBER: _ClassVar[int]
    SIGNED_URL_FIELD_NUMBER: _ClassVar[int]
    FINAL_URL_FIELD_NUMBER: _ClassVar[int]
    MAX_BYTES_FIELD_NUMBER: _ClassVar[int]
    upload_id: str
    signed_url: str
    final_url: str
    max_bytes: int
    def __init__(self, upload_id: _Optional[str] = ..., signed_url: _Optional[str] = ..., final_url: _Optional[str] = ..., max_bytes: _Optional[int] = ...) -> None: ...

class FinishUploadRequest(_message.Message):
    __slots__ = ("upload_id", "width", "height")
    UPLOAD_ID_FIELD_NUMBER: _ClassVar[int]
    WIDTH_FIELD_NUMBER: _ClassVar[int]
    HEIGHT_FIELD_NUMBER: _ClassVar[int]
    upload_id: str
    width: int
    height: int
    def __init__(self, upload_id: _Optional[str] = ..., width: _Optional[int] = ..., height: _Optional[int] = ...) -> None: ...

class Role(_message.Message):
    __slots__ = ("id", "server_id", "name", "color", "position", "permissions_allow", "permissions_deny", "is_default")
    ID_FIELD_NUMBER: _ClassVar[int]
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    NAME_FIELD_NUMBER: _ClassVar[int]
    COLOR_FIELD_NUMBER: _ClassVar[int]
    POSITION_FIELD_NUMBER: _ClassVar[int]
    PERMISSIONS_ALLOW_FIELD_NUMBER: _ClassVar[int]
    PERMISSIONS_DENY_FIELD_NUMBER: _ClassVar[int]
    IS_DEFAULT_FIELD_NUMBER: _ClassVar[int]
    id: str
    server_id: str
    name: str
    color: str
    position: int
    permissions_allow: str
    permissions_deny: str
    is_default: bool
    def __init__(self, id: _Optional[str] = ..., server_id: _Optional[str] = ..., name: _Optional[str] = ..., color: _Optional[str] = ..., position: _Optional[int] = ..., permissions_allow: _Optional[str] = ..., permissions_deny: _Optional[str] = ..., is_default: _Optional[bool] = ...) -> None: ...

class RoleList(_message.Message):
    __slots__ = ("items",)
    ITEMS_FIELD_NUMBER: _ClassVar[int]
    items: _containers.RepeatedCompositeFieldContainer[Role]
    def __init__(self, items: _Optional[_Iterable[_Union[Role, _Mapping[str, object]]]] = ...) -> None: ...

class CreateRoleRequest(_message.Message):
    __slots__ = ("server_id", "name", "color", "permissions_allow", "permissions_deny")
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    NAME_FIELD_NUMBER: _ClassVar[int]
    COLOR_FIELD_NUMBER: _ClassVar[int]
    PERMISSIONS_ALLOW_FIELD_NUMBER: _ClassVar[int]
    PERMISSIONS_DENY_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    name: str
    color: str
    permissions_allow: str
    permissions_deny: str
    def __init__(self, server_id: _Optional[str] = ..., name: _Optional[str] = ..., color: _Optional[str] = ..., permissions_allow: _Optional[str] = ..., permissions_deny: _Optional[str] = ...) -> None: ...

class UpdateRoleRequest(_message.Message):
    __slots__ = ("role_id", "name", "color", "permissions_allow", "permissions_deny")
    ROLE_ID_FIELD_NUMBER: _ClassVar[int]
    NAME_FIELD_NUMBER: _ClassVar[int]
    COLOR_FIELD_NUMBER: _ClassVar[int]
    PERMISSIONS_ALLOW_FIELD_NUMBER: _ClassVar[int]
    PERMISSIONS_DENY_FIELD_NUMBER: _ClassVar[int]
    role_id: str
    name: str
    color: str
    permissions_allow: str
    permissions_deny: str
    def __init__(self, role_id: _Optional[str] = ..., name: _Optional[str] = ..., color: _Optional[str] = ..., permissions_allow: _Optional[str] = ..., permissions_deny: _Optional[str] = ...) -> None: ...

class MemberRoleRequest(_message.Message):
    __slots__ = ("server_id", "user_id", "role_id")
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    USER_ID_FIELD_NUMBER: _ClassVar[int]
    ROLE_ID_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    user_id: str
    role_id: str
    def __init__(self, server_id: _Optional[str] = ..., user_id: _Optional[str] = ..., role_id: _Optional[str] = ...) -> None: ...

class PermissionsRequest(_message.Message):
    __slots__ = ("server_id", "channel_id")
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    channel_id: str
    def __init__(self, server_id: _Optional[str] = ..., channel_id: _Optional[str] = ...) -> None: ...

class PermissionsResponse(_message.Message):
    __slots__ = ("permissions",)
    PERMISSIONS_FIELD_NUMBER: _ClassVar[int]
    permissions: str
    def __init__(self, permissions: _Optional[str] = ...) -> None: ...

class Override(_message.Message):
    __slots__ = ("id", "server_id", "scope_type", "scope_id", "target_type", "target_id", "allow", "deny")
    ID_FIELD_NUMBER: _ClassVar[int]
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    SCOPE_TYPE_FIELD_NUMBER: _ClassVar[int]
    SCOPE_ID_FIELD_NUMBER: _ClassVar[int]
    TARGET_TYPE_FIELD_NUMBER: _ClassVar[int]
    TARGET_ID_FIELD_NUMBER: _ClassVar[int]
    ALLOW_FIELD_NUMBER: _ClassVar[int]
    DENY_FIELD_NUMBER: _ClassVar[int]
    id: str
    server_id: str
    scope_type: str
    scope_id: str
    target_type: str
    target_id: str
    allow: str
    deny: str
    def __init__(self, id: _Optional[str] = ..., server_id: _Optional[str] = ..., scope_type: _Optional[str] = ..., scope_id: _Optional[str] = ..., target_type: _Optional[str] = ..., target_id: _Optional[str] = ..., allow: _Optional[str] = ..., deny: _Optional[str] = ...) -> None: ...

class OverrideList(_message.Message):
    __slots__ = ("items",)
    ITEMS_FIELD_NUMBER: _ClassVar[int]
    items: _containers.RepeatedCompositeFieldContainer[Override]
    def __init__(self, items: _Optional[_Iterable[_Union[Override, _Mapping[str, object]]]] = ...) -> None: ...

class SetOverrideRequest(_message.Message):
    __slots__ = ("server_id", "scope_type", "scope_id", "target_type", "target_id", "allow", "deny")
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    SCOPE_TYPE_FIELD_NUMBER: _ClassVar[int]
    SCOPE_ID_FIELD_NUMBER: _ClassVar[int]
    TARGET_TYPE_FIELD_NUMBER: _ClassVar[int]
    TARGET_ID_FIELD_NUMBER: _ClassVar[int]
    ALLOW_FIELD_NUMBER: _ClassVar[int]
    DENY_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    scope_type: str
    scope_id: str
    target_type: str
    target_id: str
    allow: str
    deny: str
    def __init__(self, server_id: _Optional[str] = ..., scope_type: _Optional[str] = ..., scope_id: _Optional[str] = ..., target_type: _Optional[str] = ..., target_id: _Optional[str] = ..., allow: _Optional[str] = ..., deny: _Optional[str] = ...) -> None: ...

class Invite(_message.Message):
    __slots__ = ("code", "server_id", "created_by", "expires_at", "max_uses", "uses", "label")
    CODE_FIELD_NUMBER: _ClassVar[int]
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    CREATED_BY_FIELD_NUMBER: _ClassVar[int]
    EXPIRES_AT_FIELD_NUMBER: _ClassVar[int]
    MAX_USES_FIELD_NUMBER: _ClassVar[int]
    USES_FIELD_NUMBER: _ClassVar[int]
    LABEL_FIELD_NUMBER: _ClassVar[int]
    code: str
    server_id: str
    created_by: str
    expires_at: str
    max_uses: int
    uses: int
    label: str
    def __init__(self, code: _Optional[str] = ..., server_id: _Optional[str] = ..., created_by: _Optional[str] = ..., expires_at: _Optional[str] = ..., max_uses: _Optional[int] = ..., uses: _Optional[int] = ..., label: _Optional[str] = ...) -> None: ...

class InviteList(_message.Message):
    __slots__ = ("items",)
    ITEMS_FIELD_NUMBER: _ClassVar[int]
    items: _containers.RepeatedCompositeFieldContainer[Invite]
    def __init__(self, items: _Optional[_Iterable[_Union[Invite, _Mapping[str, object]]]] = ...) -> None: ...

class CreateInviteRequest(_message.Message):
    __slots__ = ("server_id", "max_uses", "expires_in", "label")
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    MAX_USES_FIELD_NUMBER: _ClassVar[int]
    EXPIRES_IN_FIELD_NUMBER: _ClassVar[int]
    LABEL_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    max_uses: int
    expires_in: int
    label: str
    def __init__(self, server_id: _Optional[str] = ..., max_uses: _Optional[int] = ..., expires_in: _Optional[int] = ..., label: _Optional[str] = ...) -> None: ...

class Emoji(_message.Message):
    __slots__ = ("id", "shortcode", "url")
    ID_FIELD_NUMBER: _ClassVar[int]
    SHORTCODE_FIELD_NUMBER: _ClassVar[int]
    URL_FIELD_NUMBER: _ClassVar[int]
    id: str
    shortcode: str
    url: str
    def __init__(self, id: _Optional[str] = ..., shortcode: _Optional[str] = ..., url: _Optional[str] = ...) -> None: ...

class EmojiList(_message.Message):
    __slots__ = ("items",)
    ITEMS_FIELD_NUMBER: _ClassVar[int]
    items: _containers.RepeatedCompositeFieldContainer[Emoji]
    def __init__(self, items: _Optional[_Iterable[_Union[Emoji, _Mapping[str, object]]]] = ...) -> None: ...

class Command(_message.Message):
    __slots__ = ("id", "server_id", "name", "description", "options", "required_permissions", "direct_messages", "bot_permissions")
    ID_FIELD_NUMBER: _ClassVar[int]
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    NAME_FIELD_NUMBER: _ClassVar[int]
    DESCRIPTION_FIELD_NUMBER: _ClassVar[int]
    OPTIONS_FIELD_NUMBER: _ClassVar[int]
    REQUIRED_PERMISSIONS_FIELD_NUMBER: _ClassVar[int]
    DIRECT_MESSAGES_FIELD_NUMBER: _ClassVar[int]
    BOT_PERMISSIONS_FIELD_NUMBER: _ClassVar[int]
    id: str
    server_id: str
    name: str
    description: str
    options: _containers.RepeatedCompositeFieldContainer[CommandOption]
    required_permissions: str
    direct_messages: bool
    bot_permissions: str
    def __init__(self, id: _Optional[str] = ..., server_id: _Optional[str] = ..., name: _Optional[str] = ..., description: _Optional[str] = ..., options: _Optional[_Iterable[_Union[CommandOption, _Mapping[str, object]]]] = ..., required_permissions: _Optional[str] = ..., direct_messages: _Optional[bool] = ..., bot_permissions: _Optional[str] = ...) -> None: ...

class CommandOption(_message.Message):
    __slots__ = ("type", "name", "description", "required", "choices", "autocomplete", "min", "max", "options")
    TYPE_FIELD_NUMBER: _ClassVar[int]
    NAME_FIELD_NUMBER: _ClassVar[int]
    DESCRIPTION_FIELD_NUMBER: _ClassVar[int]
    REQUIRED_FIELD_NUMBER: _ClassVar[int]
    CHOICES_FIELD_NUMBER: _ClassVar[int]
    AUTOCOMPLETE_FIELD_NUMBER: _ClassVar[int]
    MIN_FIELD_NUMBER: _ClassVar[int]
    MAX_FIELD_NUMBER: _ClassVar[int]
    OPTIONS_FIELD_NUMBER: _ClassVar[int]
    type: str
    name: str
    description: str
    required: bool
    choices: _containers.RepeatedCompositeFieldContainer[CommandChoice]
    autocomplete: bool
    min: float
    max: float
    options: _containers.RepeatedCompositeFieldContainer[CommandOption]
    def __init__(self, type: _Optional[str] = ..., name: _Optional[str] = ..., description: _Optional[str] = ..., required: _Optional[bool] = ..., choices: _Optional[_Iterable[_Union[CommandChoice, _Mapping[str, object]]]] = ..., autocomplete: _Optional[bool] = ..., min: _Optional[float] = ..., max: _Optional[float] = ..., options: _Optional[_Iterable[_Union[CommandOption, _Mapping[str, object]]]] = ...) -> None: ...

class CommandChoice(_message.Message):
    __slots__ = ("name", "value")
    NAME_FIELD_NUMBER: _ClassVar[int]
    VALUE_FIELD_NUMBER: _ClassVar[int]
    name: str
    value: OptionValue
    def __init__(self, name: _Optional[str] = ..., value: _Optional[_Union[OptionValue, _Mapping[str, object]]] = ...) -> None: ...

class OptionValue(_message.Message):
    __slots__ = ("text", "number", "boolean")
    TEXT_FIELD_NUMBER: _ClassVar[int]
    NUMBER_FIELD_NUMBER: _ClassVar[int]
    BOOLEAN_FIELD_NUMBER: _ClassVar[int]
    text: str
    number: float
    boolean: bool
    def __init__(self, text: _Optional[str] = ..., number: _Optional[float] = ..., boolean: _Optional[bool] = ...) -> None: ...

class CommandScope(_message.Message):
    __slots__ = ("server_id",)
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    def __init__(self, server_id: _Optional[str] = ...) -> None: ...

class SetCommandsRequest(_message.Message):
    __slots__ = ("server_id", "commands")
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    COMMANDS_FIELD_NUMBER: _ClassVar[int]
    server_id: str
    commands: _containers.RepeatedCompositeFieldContainer[Command]
    def __init__(self, server_id: _Optional[str] = ..., commands: _Optional[_Iterable[_Union[Command, _Mapping[str, object]]]] = ...) -> None: ...

class CommandList(_message.Message):
    __slots__ = ("items",)
    ITEMS_FIELD_NUMBER: _ClassVar[int]
    items: _containers.RepeatedCompositeFieldContainer[Command]
    def __init__(self, items: _Optional[_Iterable[_Union[Command, _Mapping[str, object]]]] = ...) -> None: ...

class ComponentRow(_message.Message):
    __slots__ = ("components",)
    COMPONENTS_FIELD_NUMBER: _ClassVar[int]
    components: _containers.RepeatedCompositeFieldContainer[Component]
    def __init__(self, components: _Optional[_Iterable[_Union[Component, _Mapping[str, object]]]] = ...) -> None: ...

class Component(_message.Message):
    __slots__ = ("type", "custom_id", "disabled", "label", "style", "url", "emoji", "placeholder", "options", "min_values", "max_values")
    TYPE_FIELD_NUMBER: _ClassVar[int]
    CUSTOM_ID_FIELD_NUMBER: _ClassVar[int]
    DISABLED_FIELD_NUMBER: _ClassVar[int]
    LABEL_FIELD_NUMBER: _ClassVar[int]
    STYLE_FIELD_NUMBER: _ClassVar[int]
    URL_FIELD_NUMBER: _ClassVar[int]
    EMOJI_FIELD_NUMBER: _ClassVar[int]
    PLACEHOLDER_FIELD_NUMBER: _ClassVar[int]
    OPTIONS_FIELD_NUMBER: _ClassVar[int]
    MIN_VALUES_FIELD_NUMBER: _ClassVar[int]
    MAX_VALUES_FIELD_NUMBER: _ClassVar[int]
    type: str
    custom_id: str
    disabled: bool
    label: str
    style: str
    url: str
    emoji: str
    placeholder: str
    options: _containers.RepeatedCompositeFieldContainer[SelectOption]
    min_values: int
    max_values: int
    def __init__(self, type: _Optional[str] = ..., custom_id: _Optional[str] = ..., disabled: _Optional[bool] = ..., label: _Optional[str] = ..., style: _Optional[str] = ..., url: _Optional[str] = ..., emoji: _Optional[str] = ..., placeholder: _Optional[str] = ..., options: _Optional[_Iterable[_Union[SelectOption, _Mapping[str, object]]]] = ..., min_values: _Optional[int] = ..., max_values: _Optional[int] = ...) -> None: ...

class SelectOption(_message.Message):
    __slots__ = ("label", "value", "description", "emoji", "selected")
    LABEL_FIELD_NUMBER: _ClassVar[int]
    VALUE_FIELD_NUMBER: _ClassVar[int]
    DESCRIPTION_FIELD_NUMBER: _ClassVar[int]
    EMOJI_FIELD_NUMBER: _ClassVar[int]
    SELECTED_FIELD_NUMBER: _ClassVar[int]
    label: str
    value: str
    description: str
    emoji: str
    selected: bool
    def __init__(self, label: _Optional[str] = ..., value: _Optional[str] = ..., description: _Optional[str] = ..., emoji: _Optional[str] = ..., selected: _Optional[bool] = ...) -> None: ...

class Form(_message.Message):
    __slots__ = ("custom_id", "title", "fields")
    CUSTOM_ID_FIELD_NUMBER: _ClassVar[int]
    TITLE_FIELD_NUMBER: _ClassVar[int]
    FIELDS_FIELD_NUMBER: _ClassVar[int]
    custom_id: str
    title: str
    fields: _containers.RepeatedCompositeFieldContainer[FormField]
    def __init__(self, custom_id: _Optional[str] = ..., title: _Optional[str] = ..., fields: _Optional[_Iterable[_Union[FormField, _Mapping[str, object]]]] = ...) -> None: ...

class FormField(_message.Message):
    __slots__ = ("custom_id", "label", "style", "placeholder", "value", "required", "min_length", "max_length")
    CUSTOM_ID_FIELD_NUMBER: _ClassVar[int]
    LABEL_FIELD_NUMBER: _ClassVar[int]
    STYLE_FIELD_NUMBER: _ClassVar[int]
    PLACEHOLDER_FIELD_NUMBER: _ClassVar[int]
    VALUE_FIELD_NUMBER: _ClassVar[int]
    REQUIRED_FIELD_NUMBER: _ClassVar[int]
    MIN_LENGTH_FIELD_NUMBER: _ClassVar[int]
    MAX_LENGTH_FIELD_NUMBER: _ClassVar[int]
    custom_id: str
    label: str
    style: str
    placeholder: str
    value: str
    required: bool
    min_length: int
    max_length: int
    def __init__(self, custom_id: _Optional[str] = ..., label: _Optional[str] = ..., style: _Optional[str] = ..., placeholder: _Optional[str] = ..., value: _Optional[str] = ..., required: _Optional[bool] = ..., min_length: _Optional[int] = ..., max_length: _Optional[int] = ...) -> None: ...

class Interaction(_message.Message):
    __slots__ = ("id", "type", "channel_id", "server_id", "user_id", "created_at", "permissions", "command_id", "command_name", "subcommand", "options", "focused", "custom_id", "values", "message", "fields")
    class FieldsEntry(_message.Message):
        __slots__ = ("key", "value")
        KEY_FIELD_NUMBER: _ClassVar[int]
        VALUE_FIELD_NUMBER: _ClassVar[int]
        key: str
        value: str
        def __init__(self, key: _Optional[str] = ..., value: _Optional[str] = ...) -> None: ...
    ID_FIELD_NUMBER: _ClassVar[int]
    TYPE_FIELD_NUMBER: _ClassVar[int]
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    USER_ID_FIELD_NUMBER: _ClassVar[int]
    CREATED_AT_FIELD_NUMBER: _ClassVar[int]
    PERMISSIONS_FIELD_NUMBER: _ClassVar[int]
    COMMAND_ID_FIELD_NUMBER: _ClassVar[int]
    COMMAND_NAME_FIELD_NUMBER: _ClassVar[int]
    SUBCOMMAND_FIELD_NUMBER: _ClassVar[int]
    OPTIONS_FIELD_NUMBER: _ClassVar[int]
    FOCUSED_FIELD_NUMBER: _ClassVar[int]
    CUSTOM_ID_FIELD_NUMBER: _ClassVar[int]
    VALUES_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_FIELD_NUMBER: _ClassVar[int]
    FIELDS_FIELD_NUMBER: _ClassVar[int]
    id: str
    type: str
    channel_id: str
    server_id: str
    user_id: str
    created_at: str
    permissions: str
    command_id: str
    command_name: str
    subcommand: str
    options: _containers.RepeatedCompositeFieldContainer[InteractionOption]
    focused: str
    custom_id: str
    values: _containers.RepeatedScalarFieldContainer[str]
    message: Message
    fields: _containers.ScalarMap[str, str]
    def __init__(self, id: _Optional[str] = ..., type: _Optional[str] = ..., channel_id: _Optional[str] = ..., server_id: _Optional[str] = ..., user_id: _Optional[str] = ..., created_at: _Optional[str] = ..., permissions: _Optional[str] = ..., command_id: _Optional[str] = ..., command_name: _Optional[str] = ..., subcommand: _Optional[str] = ..., options: _Optional[_Iterable[_Union[InteractionOption, _Mapping[str, object]]]] = ..., focused: _Optional[str] = ..., custom_id: _Optional[str] = ..., values: _Optional[_Iterable[str]] = ..., message: _Optional[_Union[Message, _Mapping[str, object]]] = ..., fields: _Optional[_Mapping[str, str]] = ...) -> None: ...

class InteractionOption(_message.Message):
    __slots__ = ("name", "value")
    NAME_FIELD_NUMBER: _ClassVar[int]
    VALUE_FIELD_NUMBER: _ClassVar[int]
    name: str
    value: OptionValue
    def __init__(self, name: _Optional[str] = ..., value: _Optional[_Union[OptionValue, _Mapping[str, object]]] = ...) -> None: ...

class InteractionResponse(_message.Message):
    __slots__ = ("interaction_id", "message", "defer", "update", "defer_update", "form", "choices")
    INTERACTION_ID_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_FIELD_NUMBER: _ClassVar[int]
    DEFER_FIELD_NUMBER: _ClassVar[int]
    UPDATE_FIELD_NUMBER: _ClassVar[int]
    DEFER_UPDATE_FIELD_NUMBER: _ClassVar[int]
    FORM_FIELD_NUMBER: _ClassVar[int]
    CHOICES_FIELD_NUMBER: _ClassVar[int]
    interaction_id: str
    message: InteractionMessage
    defer: DeferMessage
    update: InteractionMessage
    defer_update: Empty
    form: Form
    choices: Choices
    def __init__(self, interaction_id: _Optional[str] = ..., message: _Optional[_Union[InteractionMessage, _Mapping[str, object]]] = ..., defer: _Optional[_Union[DeferMessage, _Mapping[str, object]]] = ..., update: _Optional[_Union[InteractionMessage, _Mapping[str, object]]] = ..., defer_update: _Optional[_Union[Empty, _Mapping[str, object]]] = ..., form: _Optional[_Union[Form, _Mapping[str, object]]] = ..., choices: _Optional[_Union[Choices, _Mapping[str, object]]] = ...) -> None: ...

class InteractionMessage(_message.Message):
    __slots__ = ("body", "ephemeral")
    BODY_FIELD_NUMBER: _ClassVar[int]
    EPHEMERAL_FIELD_NUMBER: _ClassVar[int]
    body: MessageBody
    ephemeral: bool
    def __init__(self, body: _Optional[_Union[MessageBody, _Mapping[str, object]]] = ..., ephemeral: _Optional[bool] = ...) -> None: ...

class DeferMessage(_message.Message):
    __slots__ = ("ephemeral",)
    EPHEMERAL_FIELD_NUMBER: _ClassVar[int]
    ephemeral: bool
    def __init__(self, ephemeral: _Optional[bool] = ...) -> None: ...

class Choices(_message.Message):
    __slots__ = ("items",)
    ITEMS_FIELD_NUMBER: _ClassVar[int]
    items: _containers.RepeatedCompositeFieldContainer[CommandChoice]
    def __init__(self, items: _Optional[_Iterable[_Union[CommandChoice, _Mapping[str, object]]]] = ...) -> None: ...

class InteractionResponseResult(_message.Message):
    __slots__ = ("message",)
    MESSAGE_FIELD_NUMBER: _ClassVar[int]
    message: Message
    def __init__(self, message: _Optional[_Union[Message, _Mapping[str, object]]] = ...) -> None: ...

class FollowUpRequest(_message.Message):
    __slots__ = ("interaction_id", "message")
    INTERACTION_ID_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_FIELD_NUMBER: _ClassVar[int]
    interaction_id: str
    message: InteractionMessage
    def __init__(self, interaction_id: _Optional[str] = ..., message: _Optional[_Union[InteractionMessage, _Mapping[str, object]]] = ...) -> None: ...

class EditInteractionMessageRequest(_message.Message):
    __slots__ = ("interaction_id", "message_id", "body")
    INTERACTION_ID_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_ID_FIELD_NUMBER: _ClassVar[int]
    BODY_FIELD_NUMBER: _ClassVar[int]
    interaction_id: str
    message_id: str
    body: MessageBody
    def __init__(self, interaction_id: _Optional[str] = ..., message_id: _Optional[str] = ..., body: _Optional[_Union[MessageBody, _Mapping[str, object]]] = ...) -> None: ...

class InteractionMessageRef(_message.Message):
    __slots__ = ("interaction_id", "message_id")
    INTERACTION_ID_FIELD_NUMBER: _ClassVar[int]
    MESSAGE_ID_FIELD_NUMBER: _ClassVar[int]
    interaction_id: str
    message_id: str
    def __init__(self, interaction_id: _Optional[str] = ..., message_id: _Optional[str] = ...) -> None: ...

class VoiceState(_message.Message):
    __slots__ = ("user_id", "channel_id", "server_id", "self_mute", "self_deaf", "has_camera", "has_screen", "server_mute", "server_deaf")
    USER_ID_FIELD_NUMBER: _ClassVar[int]
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    SERVER_ID_FIELD_NUMBER: _ClassVar[int]
    SELF_MUTE_FIELD_NUMBER: _ClassVar[int]
    SELF_DEAF_FIELD_NUMBER: _ClassVar[int]
    HAS_CAMERA_FIELD_NUMBER: _ClassVar[int]
    HAS_SCREEN_FIELD_NUMBER: _ClassVar[int]
    SERVER_MUTE_FIELD_NUMBER: _ClassVar[int]
    SERVER_DEAF_FIELD_NUMBER: _ClassVar[int]
    user_id: str
    channel_id: str
    server_id: str
    self_mute: bool
    self_deaf: bool
    has_camera: bool
    has_screen: bool
    server_mute: bool
    server_deaf: bool
    def __init__(self, user_id: _Optional[str] = ..., channel_id: _Optional[str] = ..., server_id: _Optional[str] = ..., self_mute: _Optional[bool] = ..., self_deaf: _Optional[bool] = ..., has_camera: _Optional[bool] = ..., has_screen: _Optional[bool] = ..., server_mute: _Optional[bool] = ..., server_deaf: _Optional[bool] = ...) -> None: ...

class VoiceStateList(_message.Message):
    __slots__ = ("items",)
    ITEMS_FIELD_NUMBER: _ClassVar[int]
    items: _containers.RepeatedCompositeFieldContainer[VoiceState]
    def __init__(self, items: _Optional[_Iterable[_Union[VoiceState, _Mapping[str, object]]]] = ...) -> None: ...

class VoiceTokenRequest(_message.Message):
    __slots__ = ("channel_id", "public_key", "pq_key_hash")
    CHANNEL_ID_FIELD_NUMBER: _ClassVar[int]
    PUBLIC_KEY_FIELD_NUMBER: _ClassVar[int]
    PQ_KEY_HASH_FIELD_NUMBER: _ClassVar[int]
    channel_id: str
    public_key: str
    pq_key_hash: str
    def __init__(self, channel_id: _Optional[str] = ..., public_key: _Optional[str] = ..., pq_key_hash: _Optional[str] = ...) -> None: ...

class VoiceTokenResponse(_message.Message):
    __slots__ = ("token", "url")
    TOKEN_FIELD_NUMBER: _ClassVar[int]
    URL_FIELD_NUMBER: _ClassVar[int]
    token: str
    url: str
    def __init__(self, token: _Optional[str] = ..., url: _Optional[str] = ...) -> None: ...

class BotKey(_message.Message):
    __slots__ = ("key", "site", "grant_id")
    KEY_FIELD_NUMBER: _ClassVar[int]
    SITE_FIELD_NUMBER: _ClassVar[int]
    GRANT_ID_FIELD_NUMBER: _ClassVar[int]
    key: str
    site: str
    grant_id: str
    def __init__(self, key: _Optional[str] = ..., site: _Optional[str] = ..., grant_id: _Optional[str] = ...) -> None: ...

class KeyChallenge(_message.Message):
    __slots__ = ("challenge", "site")
    CHALLENGE_FIELD_NUMBER: _ClassVar[int]
    SITE_FIELD_NUMBER: _ClassVar[int]
    challenge: str
    site: str
    def __init__(self, challenge: _Optional[str] = ..., site: _Optional[str] = ...) -> None: ...

class RegisterKeyRequest(_message.Message):
    __slots__ = ("proof",)
    PROOF_FIELD_NUMBER: _ClassVar[int]
    proof: str
    def __init__(self, proof: _Optional[str] = ...) -> None: ...

class GrantRequest(_message.Message):
    __slots__ = ("request",)
    REQUEST_FIELD_NUMBER: _ClassVar[int]
    request: str
    def __init__(self, request: _Optional[str] = ...) -> None: ...

class GrantRequestRef(_message.Message):
    __slots__ = ("id", "url")
    ID_FIELD_NUMBER: _ClassVar[int]
    URL_FIELD_NUMBER: _ClassVar[int]
    id: str
    url: str
    def __init__(self, id: _Optional[str] = ..., url: _Optional[str] = ...) -> None: ...

class GrantAnswer(_message.Message):
    __slots__ = ("answer",)
    ANSWER_FIELD_NUMBER: _ClassVar[int]
    answer: GrantUpdate
    def __init__(self, answer: _Optional[_Union[GrantUpdate, _Mapping[str, object]]] = ...) -> None: ...

class GrantUpdate(_message.Message):
    __slots__ = ("state", "request", "grant", "statement", "grant_id", "expires_at", "code")
    STATE_FIELD_NUMBER: _ClassVar[int]
    REQUEST_FIELD_NUMBER: _ClassVar[int]
    GRANT_FIELD_NUMBER: _ClassVar[int]
    STATEMENT_FIELD_NUMBER: _ClassVar[int]
    GRANT_ID_FIELD_NUMBER: _ClassVar[int]
    EXPIRES_AT_FIELD_NUMBER: _ClassVar[int]
    CODE_FIELD_NUMBER: _ClassVar[int]
    state: str
    request: str
    grant: str
    statement: str
    grant_id: str
    expires_at: str
    code: str
    def __init__(self, state: _Optional[str] = ..., request: _Optional[str] = ..., grant: _Optional[str] = ..., statement: _Optional[str] = ..., grant_id: _Optional[str] = ..., expires_at: _Optional[str] = ..., code: _Optional[str] = ...) -> None: ...
