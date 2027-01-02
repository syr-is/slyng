import { Module, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_PIPE, APP_INTERCEPTOR } from '@nestjs/core';
import { ZodValidationPipe } from 'nestjs-zod';
import { RecordIdInterceptor } from './common/record-id.interceptor';
import { DbModule } from './db/db.module';
import { StorageModule } from './storage/storage.module';
import { DbService } from './db/db.service';
import { ServerModule } from './server/server.module';
import { ChannelModule } from './channel/channel.module';
import { MessageModule } from './message/message.module';
import { GatewayModule } from './gateway/gateway.module';
import { EmbedModule } from './embed/embed.module';
import { MemberModule } from './member/member.module';
import { AuthModule } from './auth/auth.module';
import { RoleModule } from './role/role.module';
import { ProfileWatcherModule } from './profile-watcher/profile-watcher.module';
import { UploadModule } from './upload/upload.module';
import { ProxyModule } from './proxy/proxy.module';
import { UserModule } from './user/user.module';
import { VoiceModule } from './voice/voice.module';
import { AuditLogModule } from './audit-log/audit-log.module';
import { RelationModule } from './relation/relation.module';
import { OverrideModule } from './permission-override/override.module';
import { CategoryModule } from './category/category.module';
import { EncryptionModule } from './encryption/encryption.module';
import { GroupModule } from './group/group.module';
import { NotificationModule } from './notification/notification.module';
import { BotAccessModule } from './bot-access/bot-access.module';
import { BotSandboxModule } from './bot-sandbox/bot-sandbox.module';
import { BotTeamModule } from './bot-team/bot-team.module';
import { BotApiModule } from './bot-api/bot-api.module';
import { InteractionModule } from './interaction/interaction.module';
import { IntegrationModule } from './integration/integration.module';
import { AccountDeletionModule } from './account-deletion/account-deletion.module';
import { IdpModule } from './idp/idp.module';
import { ServerMediaModule } from './server-media/server-media.module';
import { ClipsModule } from './clips/clips.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { BotGrantsModule } from './bot-grants/bot-grants.module';
import { GrantsModule } from './grants/grants.module';
import { SignInModule } from './sign-in/sign-in.module';
import { SiteReportModule } from './site-report/site-report.module';
import { ReportModule } from './report/report.module';
import { join } from 'node:path';

@Module({
	imports: [
		ConfigModule.forRoot({
			isGlobal: true,
			envFilePath: [
				join(process.cwd(), '../../../.env.local'),
				join(process.cwd(), '../../../.env')
			]
		}),
		DbModule,
		StorageModule,
		ServerModule,
		ChannelModule,
		MessageModule,
		GatewayModule,
		EmbedModule,
		MemberModule,
		AuthModule,
		RoleModule,
		ProfileWatcherModule,
		UploadModule,
		ProxyModule,
		UserModule,
		VoiceModule,
		AuditLogModule,
		RelationModule,
		OverrideModule,
		CategoryModule,
		IdpModule,
		BotAccessModule,
		BotTeamModule,
		BotSandboxModule,
		AccountDeletionModule,
		IntegrationModule,
		ServerMediaModule,
		ClipsModule,
		ReportModule,
		SiteReportModule,
		NotificationModule,
		GroupModule,
		EncryptionModule,
		InteractionModule,
		DashboardModule,
		GrantsModule,
		SignInModule,
		BotGrantsModule,
		BotApiModule
	],
	providers: [
		{ provide: APP_PIPE, useClass: ZodValidationPipe },
		{ provide: APP_INTERCEPTOR, useClass: RecordIdInterceptor }
	]
})
export class AppModule implements OnModuleInit, OnModuleDestroy {
	private readonly logger = new Logger(AppModule.name);

	constructor(private readonly db: DbService) {}

	async onModuleInit() {
		await this.db.connect();
		await this.db.initializeSchema();
		this.logger.log('Application initialized');
	}

	async onModuleDestroy() {
		await this.db.disconnect();
		this.logger.log('Application destroyed');
	}
}
