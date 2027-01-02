import {
	BotDayRepository,
	BotProposalRepository,
	BotTeamMemberRepository,
	BotTeamRepository,
	BotTesterRepository
} from '../bot-access/bot-access.repository';
import {
	BotRepository,
	BotTokenRepository,
	BotCommandRepository,
	WebhookRepository
} from '../integration/integration.repository';
import { Global, Module } from '@nestjs/common';
import { DbService } from './db.service';
import {
	ServerRepository,
	ServerApplicationRepository,
	ServerMemberRepository,
	ServerRoleRepository,
	ServerInviteRepository,
	ServerBanRepository,
	ServerTimeoutRepository,
	ServerVoiceLimitRepository
} from '../server/server.repository';
import {
	ChannelRepository,
	ChannelParticipantRepository,
	ChannelCategoryRepository,
	ChannelReadStateRepository,
	ThreadFollowRepository
} from '../channel/channel.repository';
import {
	MessageRepository,
	MessageReactionRepository,
	PinnedMessageRepository,
	PollVoteRepository
} from '../message/message.repository';
import {
	ConnectionRepository,
	KeyGrantRepository,
	KeyRevocationRepository,
	SignedActionRepository,
	UsedNonceRepository
} from '../grants/grants.repository';
import { VoiceStateRepository } from '../voice/voice.repository';
import { UserRepository, PlatformSessionRepository } from '../auth/user.repository';
import { UploadRepository } from '../upload/upload.repository';
import { AuditLogRepository } from '../audit-log/audit-log.repository';
import {
	FriendshipRepository,
	UserBlockRepository,
	UserIgnoreRepository,
	CloseFriendRepository
} from '../relation/relation.repository';
import { PermissionOverrideRepository } from '../permission-override/override.repository';
import {
	LocalAccountRepository,
	IdentityRepository,
	DelegatedKeyRepository,
	IdpProfileRepository
} from '../idp/idp.repository';
import { LibraryUploadRepository, FolderRepository } from '../idp/idp-content.repository';
import { PostMentionRepository, PostRepository } from '../idp/idp-post.repository';
import { SiteReportRepository } from '../site-report/site-report.repository';
import { EmojiRepository, GifRepository } from '../idp/idp-media.repository';
import {
	ServerEmojiRepository,
	ServerGifRepository
} from '../server-media/server-media.repository';
import {
	CommentRepository,
	ReactionRepository,
	FollowRepository
} from '../idp/idp-interaction.repository';
import { IdentityRegistryRepository, OutboxRepository } from '../idp/idp-registry.repository';
import {
	NotificationLevelRepository,
	PushSubscriptionRepository
} from '../notification/notification.repository';
import {
	ConversationEpochRepository,
	ConversationKeyRepository,
	DeviceLogRepository,
	DeviceRequestRepository
} from '../encryption/encryption.repository';
import { SecondFactorRepository } from '../idp/second-factor.repository';
import { DashboardVisitRepository } from '../dashboard/dashboard.repository';
import { IdentityAliasRepository } from '../idp/identity-alias.repository';
import { IdentityRotationRepository } from '../idp/idp-rotation.repository';
import { ReportRepository } from '../report/report.repository';
import { IdpAuditRepository } from '../idp/idp-audit.repository';
import { TransferRepository } from '../idp/transfer.repository';

const repositories = [
	KeyGrantRepository,
	KeyRevocationRepository,
	UsedNonceRepository,
	SignedActionRepository,
	ConnectionRepository,
	ServerRepository,
	ServerApplicationRepository,
	ServerMemberRepository,
	ServerRoleRepository,
	ServerInviteRepository,
	ServerBanRepository,
	ServerTimeoutRepository,
	ServerVoiceLimitRepository,
	ReportRepository,
	ChannelRepository,
	ChannelParticipantRepository,
	ChannelCategoryRepository,
	ChannelReadStateRepository,
	ThreadFollowRepository,
	BotRepository,
	BotTokenRepository,
	BotCommandRepository,
	BotTeamRepository,
	BotTeamMemberRepository,
	BotTesterRepository,
	BotProposalRepository,
	BotDayRepository,
	WebhookRepository,
	MessageRepository,
	MessageReactionRepository,
	PinnedMessageRepository,
	PollVoteRepository,
	VoiceStateRepository,
	UserRepository,
	PlatformSessionRepository,
	UploadRepository,
	AuditLogRepository,
	FriendshipRepository,
	UserBlockRepository,
	UserIgnoreRepository,
	CloseFriendRepository,
	PermissionOverrideRepository,
	LocalAccountRepository,
	IdentityRepository,
	DelegatedKeyRepository,
	IdpProfileRepository,
	LibraryUploadRepository,
	FolderRepository,
	PostRepository,
	PostMentionRepository,
	SiteReportRepository,
	EmojiRepository,
	GifRepository,
	ServerEmojiRepository,
	ServerGifRepository,
	CommentRepository,
	ReactionRepository,
	FollowRepository,
	IdentityRegistryRepository,
	OutboxRepository,
	IdentityAliasRepository,
	DashboardVisitRepository,
	IdentityRotationRepository,
	SecondFactorRepository,
	NotificationLevelRepository,
	PushSubscriptionRepository,
	IdpAuditRepository,
	TransferRepository,
	DeviceLogRepository,
	DeviceRequestRepository,
	ConversationEpochRepository,
	ConversationKeyRepository
];

@Global()
@Module({
	providers: [DbService, ...repositories],
	exports: [DbService, ...repositories]
})
export class DbModule {}
