import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from '../auth/auth.module';
import { AccountService } from './account.service';
import { CredentialsController } from './credentials.controller';
import { CredentialsService } from './credentials.service';
import { DelegationStoreService } from './delegation-store.service';
import { IdpAuditService } from './idp-audit.service';
import { IdpCryptoService } from './idp-crypto.service';
import { IdpJwtService } from './idp-jwt.service';
import { IdpPublicController } from './idp-public.controller';
import { IdpPublicService } from './idp-public.service';
import { IdpStorageService } from './idp-storage.service';
import { KvService } from './kv.service';
import { LocalAuthController } from './local-auth.controller';
import { PlatformController } from './platform.controller';
import { PlatformService } from './platform.service';
import { PlatformTokenGuard } from './platform-token.guard';
import { PostController } from './post.controller';
import { PostService } from './post.service';
import { FeedController } from './feed.controller';
import { FeedService } from './feed.service';
import { EmojiController } from './emoji.controller';
import { EmojiService } from './emoji.service';
import { GifController } from './gif.controller';
import { GifService } from './gif.service';
import { IdentityUpgradeController } from './identity-upgrade.controller';
import { IdentityUpgradeRepository } from './identity-upgrade.repository';
import { IdentityUpgradeService } from './identity-upgrade.service';
import { InstanceController } from './instance.controller';
import { InstanceConfigService } from './instance-config.service';
import { InstanceAdminService } from './instance-admin.service';
import { LibraryController } from './library.controller';
import { LibraryService } from './library.service';
import { ProfileService } from './profile.service';
import { SecondFactorController } from './second-factor.controller';
import { SecondFactorService } from './second-factor.service';
import { StoryController } from './story.controller';
import { StoryService } from './story.service';
import { CommentController, ReactionController, FollowController } from './interaction.controller';
import { CommentService } from './comment.service';
import { ReactionService } from './reaction.service';
import { FollowService } from './follow.service';
import { RegistryController } from './registry.controller';
import { RegistryService } from './registry.service';
import { RotationController } from './rotation.controller';
import { RotationService } from './rotation.service';
import { RootKeyService } from './root-key.service';
import { RemoteRootKeyService } from './remote-root-key.service';
import { IndependentLoginController } from './independent-login.controller';
import { TransferController } from './transfer.controller';
import { TransferService } from './transfer.service';
import { WorkerLinkService } from './worker-link.service';
import { SiteKeyService } from './site-key.service';
import { WellKnownController } from './well-known.controller';

/**
 * Local identity provider — slyng acting as a full syr instance.
 * Repositories for the IdP tables live in DbModule (global) like every
 * other repository; this module owns the services + endpoints.
 */
@Module({
	imports: [
		AuthModule,
		// Scoped rate limits for the local-auth endpoints (per-route
		// @Throttle overrides); not registered as a global guard.
		ThrottlerModule.forRoot({
			throttlers: [{ name: 'default', ttl: 60_000, limit: 30 }],
			// The end-to-end tests sign up dozens of people from one address.
			// Ignored in production, whatever the variable says.
			skipIf: () => process.env.NODE_ENV !== 'production' && process.env.SLYNG_RATE_LIMIT === 'off'
		})
	],
	controllers: [
		LocalAuthController,
		CredentialsController,
		SecondFactorController,
		WellKnownController,
		IdpPublicController,
		PlatformController,
		StoryController,
		// Before the posts, whose routes take any two segments.
		FeedController,
		PostController,
		EmojiController,
		GifController,
		LibraryController,
		InstanceController,
		CommentController,
		ReactionController,
		FollowController,
		RegistryController,
		RotationController,
		IdentityUpgradeController,
		IndependentLoginController,
		TransferController
	],
	providers: [
		SiteKeyService,
		IdpCryptoService,
		IdpJwtService,
		KvService,
		PlatformService,
		AccountService,
		CredentialsService,
		SecondFactorService,
		IdpPublicService,
		IdpStorageService,
		IdpAuditService,
		ProfileService,
		StoryService,
		PostService,
		FeedService,
		EmojiService,
		GifService,
		LibraryService,
		InstanceConfigService,
		InstanceAdminService,
		CommentService,
		ReactionService,
		FollowService,
		RegistryService,
		RotationService,
		IdentityUpgradeRepository,
		IdentityUpgradeService,
		RootKeyService,
		RemoteRootKeyService,
		TransferService,
		WorkerLinkService,
		DelegationStoreService,
		PlatformTokenGuard
	],
	exports: [
		SiteKeyService,
		CredentialsService,
		IdpCryptoService,
		IdpJwtService,
		KvService,
		PlatformService,
		AccountService,
		IdpPublicService,
		IdpStorageService,
		IdpAuditService,
		ProfileService,
		StoryService,
		PostService,
		FeedService,
		InstanceConfigService,
		InstanceAdminService,
		DelegationStoreService,
		RootKeyService,
		IdentityUpgradeService,
		RemoteRootKeyService,
		TransferService
	]
})
export class IdpModule {}
