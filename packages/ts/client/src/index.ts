/**
 * `@slyng/client` — typed namespace adapter over the wasm-pack-emitted
 * Rust client. Every entity / endpoint type is auto-derived from
 * `slyng-types` (the source-of-truth Rust crate) via tsify-next.
 *
 * Usage:
 *
 *     import { initSlyngClient } from '@slyng/client';
 *
 *     const client = await initSlyngClient('https://app.slyng.gg');
 *     await client.auth.login('https://app.syr.is');
 *     const me = await client.auth.me();
 *     const servers = await client.servers.list();
 *
 * Types are also re-exported here for convenience:
 *
 *     import type { Server, Channel, Message } from '@slyng/client';
 *
 * The canonical source for any type is `@slyng/client/wasm` (the
 * wasm-pack output). The re-exports below are a stable surface that
 * doesn't reach into `dist/wasm/web/`.
 */

export { initSlyngClient, createSlyngRealtime } from './adapter.js';
export type { SlyngClient, RealtimeHandle, WsState } from './adapter.js';

// Auto-derived data types from the wasm-pack `.d.ts`. Adding more
// here is purely a convenience — every type is reachable via
// `@slyng/client/wasm` regardless.
export type {
	AllowDms,
	AllowFriendRequests,
	Attachment,
	AuditAction,
	AuditLog,
	AuditTargetKind,
	BanMemberInput,
	BlockedRow,
	Channel,
	ChannelCategory,
	ChannelParticipant,
	ChannelReorderInput,
	ChannelType,
	CreateDmResponse,
	CreateInviteInput,
	CreateInviteResponse,
	DmChannelSummary,
	Embed,
	EncryptedContent,
	ExchangeRequest,
	ExchangeResponse,
	Friendship,
	FriendshipRow,
	FriendshipStatus,
	Identity,
	IgnoredRow,
	InvitePreview,
	InvitePreviewServer,
	InviteJoinResponse,
	InviteTargetKind,
	KickMemberQuery,
	LoginRequest,
	LoginResponse,
	MemberMessageEntry,
	MemberMessagePerChannel,
	MemberMessageStats,
	MemberPermissionsView,
	Message,
	MessageReaction,
	MessageType,
	MyPermissions,
	PageAuditLog,
	PageBlockedRow,
	PageFriendshipRow,
	PageIgnoredRow,
	PageMemberMessageEntry,
	PageServerBan,
	PageServerInvite,
	PageServerMember,
	PageTrashMessageEntry,
	PaginatedQuery,
	ParticipantRole,
	PendingFriendRequest,
	PermissionOverride,
	PermissionScopeType,
	PermissionTargetType,
	PermissionTree,
	PermissionTreeCategory,
	PermissionTreeChannel,
	PermissionTreeServer,
	Presence,
	PresenceStatus,
	PurgeMessagesInput,
	ReactionKind,
	ReactionSummary,
	RelationsSnapshot,
	SendMessageInput,
	Server,
	ServerBan,
	ServerInvite,
	ServerMember,
	ServerRole,
	SuccessResponse,
	TransferOwnershipResponse,
	TrashChannelEntry,
	TrashMessageEntry,
	TrashRoleEntry,
	UpdateInviteInput,
	UpdateMyselfInput,
	UploadFinalizeInput,
	UploadFinalizeResponse,
	UploadPresignInput,
	UploadPresignResponse,
	UpsertOverrideInput,
	User,
	UserBlock,
	UserIgnore,
	UserResolveResult,
	VisibleChannelSummary,
	VoiceState,
	VoiceTokenResponse,
} from './adapter.js';
