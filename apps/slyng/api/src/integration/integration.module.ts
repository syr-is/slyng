import { Module } from '@nestjs/common';
import { AccountDeletionModule } from '../account-deletion/account-deletion.module';
import { AuthModule } from '../auth/auth.module';
import { BotTeamModule } from '../bot-team/bot-team.module';
import { IdpModule } from '../idp/idp.module';
import { MemberModule } from '../member/member.module';
import { MessageModule } from '../message/message.module';
import { ServerModule } from '../server/server.module';
import { BotController } from './bot.controller';
import { BotService } from './bot.service';
import { WebhookController, WebhookThrottlerGuard } from './webhook.controller';
import { WebhookService } from './webhook.service';

@Module({
	imports: [
		AuthModule,
		IdpModule,
		AccountDeletionModule,
		BotTeamModule,
		ServerModule,
		MemberModule,
		MessageModule
	],
	controllers: [BotController, WebhookController],
	providers: [BotService, WebhookService, WebhookThrottlerGuard],
	exports: [BotService]
})
export class IntegrationModule {}
