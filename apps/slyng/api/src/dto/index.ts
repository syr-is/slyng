/**
 * Input DTOs for every controller `@Body()`. Each one is a
 * `createZodDto(schema)` class — the global `ZodValidationPipe`
 * (registered in `app.module.ts`) parses + rejects malformed bodies
 * before the handler runs.
 *
 * Schemas live in `@slyng/types/generated.ts`, which is itself
 * regenerated from `packages/rust/slyng-types/`'s Rust structs via
 * `pnpm --filter @slyng/types gen`. The Rust source is the canonical
 * shape — to add or change a body, edit the Rust struct and regenerate.
 *
 * Why the `dto()` helper exists: nestjs-zod v5 ties its DTO instance
 * type to `ReturnType<TSchema['parse']>` against an `UnknownSchema`
 * constraint whose `parse` returns `unknown`. Under Zod 4's
 * `this`-typed parse signature that collapses to `unknown`, so
 * `class FooDto extends createZodDto(FooSchema) {}` ends up with no
 * accessible properties on the instance. The wrapper casts the
 * returned constructor to `new () => z.infer<S>` so `extends
 * dto(schema)` preserves the schema's shape on the class instance.
 * Runtime metadata (`isZodDto`, `.schema`) is unchanged; only the
 * static typing is corrected.
 */

import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
	AddReactionInputSchema,
	BanMemberInputSchema,
	CategoryReorderInputSchema,
	ChannelReorderInputSchema,
	CreateCategoryInputSchema,
	CreateChannelInputSchema,
	AddGroupMemberSchema,
	CreateDmInputSchema,
	DmRequestAnswerSchema,
	CreateGroupSchema,
	CreateThreadSchema,
	AddBotSchema,
	CreateBotSchema,
	ConfirmField,
	ConfirmSchema,
	CreateBotTokenSchema,
	ReplaceBotTokenSchema,
	MoveBotSchema,
	DeviceApproveSchema,
	DeviceGrantSchema,
	DeviceRemoveSchema,
	DeviceRequestCreateSchema,
	DeviceStartSchema,
	EncryptedSchema,
	EpochCreateSchema,
	BotMessagePartsSchema,
	CreateWebhookSchema,
	UpdateBotSchema,
	UpdateWebhookSchema,
	WebhookPostSchema,
	UpdateThreadSchema,
	UpdateGroupSchema,
	CreateInviteInputSchema,
	CreateRoleInputSchema,
	CreateServerInputSchema,
	ExchangeRequestSchema,
	FriendSendInputSchema,
	LocalLoginRequestSchema,
	LocalProfilePatchSchema,
	LocalRegisterRequestSchema,
	LoginRequestSchema,
	FullProfilePatchSchema,
	ProfileAssetPresignSchema,
	PostCreateSchema,
	PostUpdateSchema,
	PostAssetPresignSchema,
	EmojiPresignSchema,
	EmojiCompleteSchema,
	EmojiCopySchema,
	GifPresignSchema,
	GifCompleteSchema,
	FolderCreateSchema,
	FolderUpdateSchema,
	LibraryPresignSchema,
	UploadPatchSchema,
	ShareLinkRequestSchema,
	IdentityMovePatchSchema,
	InstanceLimitsPatchSchema,
	CommentCreateSchema,
	CommentUpdateSchema,
	ReactionCreateSchema,
	FollowCreateSchema,
	FollowVisibilitySchema,
	RegistryAddSchema,
	RegistrySyncSchema,
	DelegationVerifyRequestSchema,
	IndependentLoginChallengeRequestSchema,
	IndependentLoginVerifyRequestSchema,
	IdentityExportRequestSchema,
	MoveRefSchema,
	RegisterWithImportSchema,
	StartImportSchema,
	StartMoveSchema,
	RotationRequestSchema,
	StoryCreateSchema,
	UploadCompleteSchema,
	PlatformChallengeRequestSchema,
	PlatformConsentApproveSchema,
	PlatformConsentDirectSchema,
	PlatformRegistrationRequestSchema,
	PlatformRevokeRequestSchema,
	PlatformSignRequestSchema,
	PlatformTokenRequestSchema,
	MarkChannelReadInputSchema,
	PinMessageInputSchema,
	PurgeMessagesInputSchema,
	RemoveReactionInputSchema,
	RoleReorderInputSchema,
	TransferOwnershipInputSchema,
	UpdateCategoryInputSchema,
	UpdateChannelInputSchema,
	UpdateInviteInputSchema,
	UpdateMyselfPolicyInputSchema,
	UpdateRoleInputSchema,
	UpdateServerInputSchema,
	UploadFinalizeInputSchema,
	UploadPresignInputSchema,
	UpsertOverrideInputSchema,
	UserIdInputSchema,
	VoiceTokenInputSchema,
	AccountDeletionSchema,
	AccountRecoverSchema,
	NotificationLevelSetSchema,
	NotificationPreviewsSchema,
	PasskeyAddSchema,
	PushEndpointSchema,
	PushSubscribeSchema,
	SecondFactorField,
	TotpConfirmSchema,
	PasswordChangeSchema,
	PasswordConfirmSchema,
	MessageSearchQuerySchema,
	PollCreateSchema,
	PollVoteSchema,
	ApplicationCreateSchema,
	ApplicationDecisionSchema,
	ServerListingSchema,
	ReportCloseSchema,
	ReportCreateSchema,
	SiteReportCreateSchema,
	TimeoutMemberSchema,
	EndBotKeySchema,
	PermissionAnswerSchema,
	RegisterBotKeySchema
} from '@slyng/types';

export function dto<S extends z.ZodTypeAny>(schema: S): new () => z.infer<S> {
	return createZodDto(schema as never) as unknown as new () => z.infer<S>;
}

// ── Auth ────────────────────────────────────────────────────────────

export class LoginDto extends dto(LoginRequestSchema) {}
export class ExchangeDto extends dto(ExchangeRequestSchema) {}
export class LocalRegisterDto extends dto(LocalRegisterRequestSchema) {}
export class AccountRecoverDto extends dto(AccountRecoverSchema.extend(SecondFactorField)) {}
export class AccountDeletionDto extends dto(AccountDeletionSchema.extend(SecondFactorField)) {}
export class PasskeyAddDto extends dto(PasskeyAddSchema) {}
export class TotpConfirmDto extends dto(TotpConfirmSchema) {}
export class PasswordChangeDto extends dto(PasswordChangeSchema.extend(SecondFactorField)) {}
export class PasswordConfirmDto extends dto(PasswordConfirmSchema.extend(SecondFactorField)) {}
export class LocalLoginDto extends dto(LocalLoginRequestSchema.extend(SecondFactorField)) {}
export class LocalProfilePatchDto extends dto(LocalProfilePatchSchema) {}

// ── Notifications ───────────────────────────────────────────────────

export class NotificationLevelSetDto extends dto(NotificationLevelSetSchema) {}
export class NotificationPreviewsDto extends dto(NotificationPreviewsSchema) {}
export class PushSubscribeDto extends dto(PushSubscribeSchema) {}
export class PushEndpointDto extends dto(PushEndpointSchema) {}

// ── Local profile hosting + stories (IdP) ───────────────────────────

export class FullProfilePatchDto extends dto(FullProfilePatchSchema) {}
export class ProfileAssetPresignDto extends dto(ProfileAssetPresignSchema) {}
export class StoryPresignDto extends dto(StoryCreateSchema) {}
export class StoryCompleteDto extends dto(UploadCompleteSchema) {}

// ── Posts (IdP) ─────────────────────────────────────────────────────

export class PostCreateDto extends dto(PostCreateSchema) {}
export class PostUpdateDto extends dto(PostUpdateSchema) {}
export class PostAssetPresignDto extends dto(PostAssetPresignSchema) {}
export class EmojiPresignDto extends dto(EmojiPresignSchema) {}
export class EmojiCompleteDto extends dto(EmojiCompleteSchema) {}
export class EmojiCopyDto extends dto(EmojiCopySchema) {}
export class GifPresignDto extends dto(GifPresignSchema) {}
export class GifCompleteDto extends dto(GifCompleteSchema) {}

// ── IdP library (P7) ────────────────────────────────────────────────
export class FolderCreateDto extends dto(FolderCreateSchema) {}
export class FolderUpdateDto extends dto(FolderUpdateSchema) {}
export class LibraryPresignDto extends dto(LibraryPresignSchema) {}
export class LibraryCompleteDto extends dto(UploadCompleteSchema) {}
export class UploadPatchDto extends dto(UploadPatchSchema) {}
export class ShareLinkDto extends dto(ShareLinkRequestSchema) {}
export class InstanceLimitsPatchDto extends dto(InstanceLimitsPatchSchema) {}

// ── Comments / reactions / follows (P8) ─────────────────────────────
export class CommentCreateDto extends dto(CommentCreateSchema) {}
export class CommentUpdateDto extends dto(CommentUpdateSchema) {}
export class ReactionCreateDto extends dto(ReactionCreateSchema) {}
export class FollowCreateDto extends dto(FollowCreateSchema) {}
export class FollowVisibilityDto extends dto(FollowVisibilitySchema) {}

// ── Registry / outbox (P9) ──────────────────────────────────────────
export class RegistryAddDto extends dto(RegistryAddSchema) {}
export class RegistrySyncDto extends dto(RegistrySyncSchema) {}

// ── Platform delegation (IdP server side) ───────────────────────────

export class PlatformRegisterDto extends dto(PlatformRegistrationRequestSchema) {}
export class PlatformTokenDto extends dto(PlatformTokenRequestSchema) {}
export class PlatformSignDto extends dto(PlatformSignRequestSchema) {}
export class PlatformChallengeDto extends dto(PlatformChallengeRequestSchema) {}
export class PlatformRevokeDto extends dto(PlatformRevokeRequestSchema) {}
export class PlatformConsentDirectDto extends dto(PlatformConsentDirectSchema) {}
export class PlatformConsentApproveDto extends dto(PlatformConsentApproveSchema) {}

// ── Syner self-custody (P10) ────────────────────────────────────────
export class DelegationVerifyDto extends dto(DelegationVerifyRequestSchema) {}
export class IndependentLoginChallengeDto extends dto(IndependentLoginChallengeRequestSchema) {}
export class IndependentLoginVerifyDto extends dto(IndependentLoginVerifyRequestSchema) {}

// ── Identity import / export (P11) ──────────────────────────────────
export class IdentityExportDto extends dto(IdentityExportRequestSchema) {}
export class StartImportDto extends dto(StartImportSchema) {}
export class StartMoveDto extends dto(StartMoveSchema) {}
export class MoveRefDto extends dto(MoveRefSchema) {}
export class RegisterWithImportDto extends dto(RegisterWithImportSchema) {}

// ── Root-key rotation (P12) ─────────────────────────────────────────
export class RotationRequestDto extends dto(RotationRequestSchema) {}

// ── Moving to a new ID ──────────────────────────────────────────────
export class IdentityMovePatchDto extends dto(IdentityMovePatchSchema) {}

// ── Server ──────────────────────────────────────────────────────────

export class CreateServerDto extends dto(CreateServerInputSchema) {}
export class UpdateServerDto extends dto(UpdateServerInputSchema) {}
export class ServerListingDto extends dto(ServerListingSchema) {}
export class ApplicationCreateDto extends dto(ApplicationCreateSchema) {}
export class ApplicationDecisionDto extends dto(ApplicationDecisionSchema) {}
export class TransferOwnershipDto extends dto(TransferOwnershipInputSchema) {}
export class CreateInviteDto extends dto(CreateInviteInputSchema) {}
export class UpdateInviteDto extends dto(UpdateInviteInputSchema) {}

// ── Channel ─────────────────────────────────────────────────────────

export class CreateChannelDto extends dto(CreateChannelInputSchema) {}
export class UpdateChannelDto extends dto(UpdateChannelInputSchema) {}
export class ChannelReorderDto extends dto(ChannelReorderInputSchema) {}
export class CreateDmDto extends dto(CreateDmInputSchema) {}
export class DmRequestAnswerDto extends dto(DmRequestAnswerSchema) {}

// ── Bots and webhooks ───────────────────────────────────────────────

export class AddBotDto extends dto(AddBotSchema) {}
export class CreateBotDto extends dto(CreateBotSchema) {}
export class CreateBotTokenDto extends dto(CreateBotTokenSchema.extend(ConfirmField)) {}
export class ReplaceBotTokenDto extends dto(ReplaceBotTokenSchema) {}
export class MoveBotDto extends dto(MoveBotSchema) {}
export class ConfirmDto extends dto(ConfirmSchema) {}
export class UpdateBotDto extends dto(UpdateBotSchema) {}
export class CreateWebhookDto extends dto(CreateWebhookSchema) {}
export class UpdateWebhookDto extends dto(UpdateWebhookSchema) {}
export class WebhookPostDto extends dto(WebhookPostSchema) {}

// ── Encryption ──────────────────────────────────────────────────────

export class DeviceStartDto extends dto(DeviceStartSchema) {}
export class DeviceRequestDto extends dto(DeviceRequestCreateSchema) {}
export class DeviceApproveDto extends dto(DeviceApproveSchema) {}
export class DeviceRemoveDto extends dto(DeviceRemoveSchema) {}
export class EpochCreateDto extends dto(EpochCreateSchema) {}

// ── Thread ──────────────────────────────────────────────────────────

export class CreateThreadDto extends dto(CreateThreadSchema) {}
export class UpdateThreadDto extends dto(UpdateThreadSchema) {}

// ── Group ───────────────────────────────────────────────────────────

export class CreateGroupDto extends dto(CreateGroupSchema) {}
export class UpdateGroupDto extends dto(UpdateGroupSchema) {}
export class AddGroupMemberDto extends dto(AddGroupMemberSchema) {}

// ── Category ────────────────────────────────────────────────────────

export class CreateCategoryDto extends dto(CreateCategoryInputSchema) {}
export class UpdateCategoryDto extends dto(UpdateCategoryInputSchema) {}
export class CategoryReorderDto extends dto(CategoryReorderInputSchema) {}

// ── Member / moderation ─────────────────────────────────────────────

export class BanMemberDto extends dto(BanMemberInputSchema) {}
export class PurgeMessagesDto extends dto(PurgeMessagesInputSchema) {}
export class TimeoutMemberDto extends dto(TimeoutMemberSchema) {}
export class ReportCreateDto extends dto(ReportCreateSchema) {}
export class SiteReportCreateDto extends dto(SiteReportCreateSchema) {}
export class ReportCloseDto extends dto(ReportCloseSchema) {}
export class MarkChannelReadDto extends dto(MarkChannelReadInputSchema) {}

// ── Message ─────────────────────────────────────────────────────────

// Hand-written rather than reusing `SendMessageInputSchema` from the
// Rust source: the existing controller accepts `reply_to` as a single
// string OR an array (legacy compat). The Rust struct only models the
// array form, so we can't generate a schema with the union.
const SendMessageSchema = z.object({
	content: z.string().max(4000).optional(),
	/** Instead of all the others. */
	encrypted: EncryptedSchema.optional(),
	reply_to: z.union([z.string(), z.array(z.string())]).optional(),
	attachments: z
		.array(
			z.object({
				url: z.string().url(),
				filename: z.string().min(1),
				mime_type: z.string().min(1),
				size: z.number().int().min(0),
				width: z.number().int().min(0).optional(),
				height: z.number().int().min(0).optional()
			})
		)
		.max(10)
		.optional(),
	...BotMessagePartsSchema.shape
});
export class SendMessageDto extends dto(SendMessageSchema) {}

const EditMessageSchema = BotMessagePartsSchema.extend({
	content: z.string().optional(),
	encrypted: EncryptedSchema.optional()
}).refine(
	({ encrypted, ...open }) =>
		Object.values(open).some((part) => part !== undefined) !== !!encrypted,
	'Send either an encrypted edit or an open one'
);
export class EditMessageDto extends dto(EditMessageSchema) {}
export class DeviceGrantDto extends dto(DeviceGrantSchema) {}
export class AddReactionDto extends dto(AddReactionInputSchema) {}
export class RemoveReactionDto extends dto(RemoveReactionInputSchema) {}
export class MessageSearchDto extends dto(MessageSearchQuerySchema) {}
export class PollCreateDto extends dto(PollCreateSchema) {}
export class PollVoteDto extends dto(PollVoteSchema) {}
export class PinMessageDto extends dto(PinMessageInputSchema) {}

// ── Bots that act for people ────────────────────────────────────────

export class PermissionAnswerDto extends dto(PermissionAnswerSchema) {}
export class RegisterBotKeyDto extends dto(RegisterBotKeySchema) {}
export class EndBotKeyDto extends dto(EndBotKeySchema) {}

// ── Permission overrides ────────────────────────────────────────────

export class UpsertOverrideDto extends dto(UpsertOverrideInputSchema) {}

// ── Relations ───────────────────────────────────────────────────────

export class FriendSendDto extends dto(FriendSendInputSchema) {}
export class BlockUserDto extends dto(UserIdInputSchema) {}
export class IgnoreUserDto extends dto(UserIdInputSchema) {}

// ── Roles ───────────────────────────────────────────────────────────

export class CreateRoleDto extends dto(CreateRoleInputSchema) {}
export class UpdateRoleDto extends dto(UpdateRoleInputSchema) {}
export class RoleReorderDto extends dto(RoleReorderInputSchema) {}

// ── Uploads ─────────────────────────────────────────────────────────

export class UploadPresignDto extends dto(UploadPresignInputSchema) {}
export class UploadFinalizeDto extends dto(UploadFinalizeInputSchema) {}

// ── User ────────────────────────────────────────────────────────────

export class UpdateMyselfDto extends dto(UpdateMyselfPolicyInputSchema) {}

// ── Voice ───────────────────────────────────────────────────────────

export class VoiceTokenDto extends dto(VoiceTokenInputSchema) {}
