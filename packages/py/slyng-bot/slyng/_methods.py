# Made from packages/rust/slyng-bot-core by codegen/build.mjs.
from abc import ABC, abstractmethod
from collections.abc import Awaitable, Callable
from typing import Final, TypeVar

from google.protobuf.message import Message

from ._proto import bot_pb2 as pb

Answer = TypeVar("Answer", bound=Message)
Sign = Callable[[str, bytes], Awaitable[bytes | None]]
"""Signs a call, given its name and the request as it is sent. Asked each time, as a signature
only works once."""

SIGNED_AS_BOT: Final = frozenset(
    {
        "UpdateServer",
        "CreateChannel",
        "UpdateChannel",
        "DeleteChannel",
        "ReorderChannels",
        "CreateCategory",
        "UpdateCategory",
        "DeleteCategory",
        "OpenDirectMessage",
        "SendMessage",
        "EditMessage",
        "DeleteMessage",
        "AddReaction",
        "RemoveReaction",
        "PinMessage",
        "UnpinMessage",
        "CreateThread",
        "UpdateThread",
        "KickMember",
        "BanMember",
        "UnbanMember",
        "TimeoutMember",
        "RemoveTimeout",
        "CreateRole",
        "UpdateRole",
        "DeleteRole",
    }
)
"""What a bot with a key signs when it acts as itself."""


class Methods(ABC):
    """Every call of the bot API, with what it takes and gives."""

    @abstractmethod
    async def call(
        self, name: str, request: Message, answer: type[Answer], sign: Sign | None = None
    ) -> Answer: ...

    async def get_me(self, sign: Sign | None = None) -> pb.User:
        return await self.call("GetMe", pb.Empty(), pb.User, sign)

    async def get_environment(self, sign: Sign | None = None) -> pb.Environment:
        return await self.call("GetEnvironment", pb.Empty(), pb.Environment, sign)

    async def get_user(self, request: pb.UserRef, sign: Sign | None = None) -> pb.User:
        return await self.call("GetUser", request, pb.User, sign)

    async def list_servers(self, sign: Sign | None = None) -> pb.ServerList:
        return await self.call("ListServers", pb.Empty(), pb.ServerList, sign)

    async def get_server(self, request: pb.ServerRef, sign: Sign | None = None) -> pb.Server:
        return await self.call("GetServer", request, pb.Server, sign)

    async def update_server(self, request: pb.UpdateServerRequest, sign: Sign | None = None) -> pb.Server:
        return await self.call("UpdateServer", request, pb.Server, sign)

    async def leave_server(self, request: pb.ServerRef, sign: Sign | None = None) -> pb.Empty:
        return await self.call("LeaveServer", request, pb.Empty, sign)

    async def list_channels(self, request: pb.ServerRef, sign: Sign | None = None) -> pb.ChannelList:
        return await self.call("ListChannels", request, pb.ChannelList, sign)

    async def create_channel(self, request: pb.CreateChannelRequest, sign: Sign | None = None) -> pb.Channel:
        return await self.call("CreateChannel", request, pb.Channel, sign)

    async def update_channel(self, request: pb.UpdateChannelRequest, sign: Sign | None = None) -> pb.Channel:
        return await self.call("UpdateChannel", request, pb.Channel, sign)

    async def delete_channel(self, request: pb.ChannelRef, sign: Sign | None = None) -> pb.Empty:
        return await self.call("DeleteChannel", request, pb.Empty, sign)

    async def reorder_channels(self, request: pb.ReorderRequest, sign: Sign | None = None) -> pb.Empty:
        return await self.call("ReorderChannels", request, pb.Empty, sign)

    async def list_categories(self, request: pb.ServerRef, sign: Sign | None = None) -> pb.CategoryList:
        return await self.call("ListCategories", request, pb.CategoryList, sign)

    async def create_category(
        self, request: pb.CreateCategoryRequest, sign: Sign | None = None
    ) -> pb.Category:
        return await self.call("CreateCategory", request, pb.Category, sign)

    async def update_category(
        self, request: pb.UpdateCategoryRequest, sign: Sign | None = None
    ) -> pb.Category:
        return await self.call("UpdateCategory", request, pb.Category, sign)

    async def delete_category(self, request: pb.CategoryRef, sign: Sign | None = None) -> pb.Empty:
        return await self.call("DeleteCategory", request, pb.Empty, sign)

    async def open_direct_message(self, request: pb.UserRef, sign: Sign | None = None) -> pb.Channel:
        return await self.call("OpenDirectMessage", request, pb.Channel, sign)

    async def list_direct_messages(self, sign: Sign | None = None) -> pb.ChannelList:
        return await self.call("ListDirectMessages", pb.Empty(), pb.ChannelList, sign)

    async def list_messages(
        self, request: pb.ListMessagesRequest, sign: Sign | None = None
    ) -> pb.MessageList:
        return await self.call("ListMessages", request, pb.MessageList, sign)

    async def search_messages(
        self, request: pb.SearchMessagesRequest, sign: Sign | None = None
    ) -> pb.MessageList:
        return await self.call("SearchMessages", request, pb.MessageList, sign)

    async def get_message(self, request: pb.MessageRef, sign: Sign | None = None) -> pb.Message:
        return await self.call("GetMessage", request, pb.Message, sign)

    async def send_message(self, request: pb.SendMessageRequest, sign: Sign | None = None) -> pb.Message:
        return await self.call("SendMessage", request, pb.Message, sign)

    async def edit_message(self, request: pb.EditMessageRequest, sign: Sign | None = None) -> pb.Message:
        return await self.call("EditMessage", request, pb.Message, sign)

    async def delete_message(self, request: pb.MessageRef, sign: Sign | None = None) -> pb.Empty:
        return await self.call("DeleteMessage", request, pb.Empty, sign)

    async def purge_messages(self, request: pb.PurgeMessagesRequest, sign: Sign | None = None) -> pb.Empty:
        return await self.call("PurgeMessages", request, pb.Empty, sign)

    async def add_reaction(self, request: pb.ReactionRequest, sign: Sign | None = None) -> pb.Empty:
        return await self.call("AddReaction", request, pb.Empty, sign)

    async def remove_reaction(self, request: pb.ReactionRequest, sign: Sign | None = None) -> pb.Empty:
        return await self.call("RemoveReaction", request, pb.Empty, sign)

    async def list_pins(self, request: pb.ChannelRef, sign: Sign | None = None) -> pb.MessageList:
        return await self.call("ListPins", request, pb.MessageList, sign)

    async def pin_message(self, request: pb.MessageRef, sign: Sign | None = None) -> pb.Empty:
        return await self.call("PinMessage", request, pb.Empty, sign)

    async def unpin_message(self, request: pb.MessageRef, sign: Sign | None = None) -> pb.Empty:
        return await self.call("UnpinMessage", request, pb.Empty, sign)

    async def create_poll(self, request: pb.CreatePollRequest, sign: Sign | None = None) -> pb.Message:
        return await self.call("CreatePoll", request, pb.Message, sign)

    async def end_poll(self, request: pb.MessageRef, sign: Sign | None = None) -> pb.Empty:
        return await self.call("EndPoll", request, pb.Empty, sign)

    async def list_poll_voters(
        self, request: pb.ListPollVotersRequest, sign: Sign | None = None
    ) -> pb.PollVoterList:
        return await self.call("ListPollVoters", request, pb.PollVoterList, sign)

    async def vote_poll(self, request: pb.VotePollRequest, sign: Sign | None = None) -> pb.Empty:
        return await self.call("VotePoll", request, pb.Empty, sign)

    async def list_threads(self, request: pb.ChannelRef, sign: Sign | None = None) -> pb.ThreadList:
        return await self.call("ListThreads", request, pb.ThreadList, sign)

    async def create_thread(self, request: pb.CreateThreadRequest, sign: Sign | None = None) -> pb.Thread:
        return await self.call("CreateThread", request, pb.Thread, sign)

    async def update_thread(self, request: pb.UpdateThreadRequest, sign: Sign | None = None) -> pb.Thread:
        return await self.call("UpdateThread", request, pb.Thread, sign)

    async def list_members(self, request: pb.ListMembersRequest, sign: Sign | None = None) -> pb.MemberList:
        return await self.call("ListMembers", request, pb.MemberList, sign)

    async def kick_member(self, request: pb.MemberReasonRequest, sign: Sign | None = None) -> pb.Empty:
        return await self.call("KickMember", request, pb.Empty, sign)

    async def ban_member(self, request: pb.BanMemberRequest, sign: Sign | None = None) -> pb.Empty:
        return await self.call("BanMember", request, pb.Empty, sign)

    async def unban_member(self, request: pb.MemberRef, sign: Sign | None = None) -> pb.Empty:
        return await self.call("UnbanMember", request, pb.Empty, sign)

    async def list_bans(self, request: pb.ListMembersRequest, sign: Sign | None = None) -> pb.BanList:
        return await self.call("ListBans", request, pb.BanList, sign)

    async def timeout_member(self, request: pb.TimeoutMemberRequest, sign: Sign | None = None) -> pb.Empty:
        return await self.call("TimeoutMember", request, pb.Empty, sign)

    async def remove_timeout(self, request: pb.MemberRef, sign: Sign | None = None) -> pb.Empty:
        return await self.call("RemoveTimeout", request, pb.Empty, sign)

    async def set_member_mute(self, request: pb.SetMemberVoiceRequest, sign: Sign | None = None) -> pb.Empty:
        return await self.call("SetMemberMute", request, pb.Empty, sign)

    async def set_member_deaf(self, request: pb.SetMemberVoiceRequest, sign: Sign | None = None) -> pb.Empty:
        return await self.call("SetMemberDeaf", request, pb.Empty, sign)

    async def list_roles(self, request: pb.ServerRef, sign: Sign | None = None) -> pb.RoleList:
        return await self.call("ListRoles", request, pb.RoleList, sign)

    async def create_role(self, request: pb.CreateRoleRequest, sign: Sign | None = None) -> pb.Role:
        return await self.call("CreateRole", request, pb.Role, sign)

    async def update_role(self, request: pb.UpdateRoleRequest, sign: Sign | None = None) -> pb.Role:
        return await self.call("UpdateRole", request, pb.Role, sign)

    async def delete_role(self, request: pb.RoleRef, sign: Sign | None = None) -> pb.Empty:
        return await self.call("DeleteRole", request, pb.Empty, sign)

    async def add_member_role(self, request: pb.MemberRoleRequest, sign: Sign | None = None) -> pb.Empty:
        return await self.call("AddMemberRole", request, pb.Empty, sign)

    async def remove_member_role(self, request: pb.MemberRoleRequest, sign: Sign | None = None) -> pb.Empty:
        return await self.call("RemoveMemberRole", request, pb.Empty, sign)

    async def get_my_permissions(
        self, request: pb.PermissionsRequest, sign: Sign | None = None
    ) -> pb.PermissionsResponse:
        return await self.call("GetMyPermissions", request, pb.PermissionsResponse, sign)

    async def list_overrides(self, request: pb.ServerRef, sign: Sign | None = None) -> pb.OverrideList:
        return await self.call("ListOverrides", request, pb.OverrideList, sign)

    async def set_override(self, request: pb.SetOverrideRequest, sign: Sign | None = None) -> pb.Override:
        return await self.call("SetOverride", request, pb.Override, sign)

    async def delete_override(self, request: pb.OverrideRef, sign: Sign | None = None) -> pb.Empty:
        return await self.call("DeleteOverride", request, pb.Empty, sign)

    async def list_invites(self, request: pb.ServerRef, sign: Sign | None = None) -> pb.InviteList:
        return await self.call("ListInvites", request, pb.InviteList, sign)

    async def create_invite(self, request: pb.CreateInviteRequest, sign: Sign | None = None) -> pb.Invite:
        return await self.call("CreateInvite", request, pb.Invite, sign)

    async def delete_invite(self, request: pb.InviteRef, sign: Sign | None = None) -> pb.Empty:
        return await self.call("DeleteInvite", request, pb.Empty, sign)

    async def list_emojis(self, request: pb.ServerRef, sign: Sign | None = None) -> pb.EmojiList:
        return await self.call("ListEmojis", request, pb.EmojiList, sign)

    async def start_upload(
        self, request: pb.StartUploadRequest, sign: Sign | None = None
    ) -> pb.StartUploadResponse:
        return await self.call("StartUpload", request, pb.StartUploadResponse, sign)

    async def finish_upload(self, request: pb.FinishUploadRequest, sign: Sign | None = None) -> pb.Attachment:
        return await self.call("FinishUpload", request, pb.Attachment, sign)

    async def set_commands(self, request: pb.SetCommandsRequest, sign: Sign | None = None) -> pb.CommandList:
        return await self.call("SetCommands", request, pb.CommandList, sign)

    async def list_commands(self, request: pb.CommandScope, sign: Sign | None = None) -> pb.CommandList:
        return await self.call("ListCommands", request, pb.CommandList, sign)

    async def respond_to_interaction(
        self, request: pb.InteractionResponse, sign: Sign | None = None
    ) -> pb.InteractionResponseResult:
        return await self.call("RespondToInteraction", request, pb.InteractionResponseResult, sign)

    async def send_follow_up(self, request: pb.FollowUpRequest, sign: Sign | None = None) -> pb.Message:
        return await self.call("SendFollowUp", request, pb.Message, sign)

    async def edit_interaction_message(
        self, request: pb.EditInteractionMessageRequest, sign: Sign | None = None
    ) -> pb.Message:
        return await self.call("EditInteractionMessage", request, pb.Message, sign)

    async def delete_interaction_message(
        self, request: pb.InteractionMessageRef, sign: Sign | None = None
    ) -> pb.Empty:
        return await self.call("DeleteInteractionMessage", request, pb.Empty, sign)

    async def get_voice_token(
        self, request: pb.VoiceTokenRequest, sign: Sign | None = None
    ) -> pb.VoiceTokenResponse:
        return await self.call("GetVoiceToken", request, pb.VoiceTokenResponse, sign)

    async def list_voice_states(self, request: pb.ServerRef, sign: Sign | None = None) -> pb.VoiceStateList:
        return await self.call("ListVoiceStates", request, pb.VoiceStateList, sign)

    async def get_key(self, sign: Sign | None = None) -> pb.BotKey:
        return await self.call("GetKey", pb.Empty(), pb.BotKey, sign)

    async def start_key(self, sign: Sign | None = None) -> pb.KeyChallenge:
        return await self.call("StartKey", pb.Empty(), pb.KeyChallenge, sign)

    async def register_key(self, request: pb.RegisterKeyRequest, sign: Sign | None = None) -> pb.BotKey:
        return await self.call("RegisterKey", request, pb.BotKey, sign)

    async def request_grant(self, request: pb.GrantRequest, sign: Sign | None = None) -> pb.GrantRequestRef:
        return await self.call("RequestGrant", request, pb.GrantRequestRef, sign)

    async def get_grant_answer(self, request: pb.GrantRequestRef, sign: Sign | None = None) -> pb.GrantAnswer:
        return await self.call("GetGrantAnswer", request, pb.GrantAnswer, sign)
