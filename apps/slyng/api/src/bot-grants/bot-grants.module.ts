import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { GrantsModule } from '../grants/grants.module';
import { IdpModule } from '../idp/idp.module';
import { NotificationModule } from '../notification/notification.module';
import { BotGrantsController } from './bot-grants.controller';
import { BotKeyService } from './bot-key.service';
import { NoticesService } from './notices.service';
import { ReadersService } from './readers.service';
import { RequestsService } from './requests.service';

/** How bots get to act for people. What they then may do is in `GrantsModule`. */
@Module({
	imports: [AuthModule, GrantsModule, IdpModule, NotificationModule],
	controllers: [BotGrantsController],
	providers: [RequestsService, BotKeyService, ReadersService, NoticesService]
})
export class BotGrantsModule {}
