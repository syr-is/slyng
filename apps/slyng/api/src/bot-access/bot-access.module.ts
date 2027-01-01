import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthModule } from '../auth/auth.module';
import { IdpModule } from '../idp/idp.module';
import { BotAccessGuard } from './bot-access.guard';
import { BotAccessService } from './bot-access.service';
import { BotNewsService } from './bot-news.service';
import { ConfirmService } from './confirm.service';

/**
 * The one check of who may do what with a bot. In `AppModule` it comes after
 * `AuthModule`, as guards run in that order and this one needs to know who it is.
 */
@Global()
@Module({
	imports: [AuthModule, IdpModule],
	providers: [
		BotAccessService,
		BotNewsService,
		ConfirmService,
		{ provide: APP_GUARD, useClass: BotAccessGuard }
	],
	exports: [BotAccessService, BotNewsService, ConfirmService]
})
export class BotAccessModule {}
