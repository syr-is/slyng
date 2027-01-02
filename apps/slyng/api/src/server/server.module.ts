import { Module } from '@nestjs/common';
import { IdpModule } from '../idp/idp.module';
import { NotificationModule } from '../notification/notification.module';
import { ApplicationNewsService } from './application-news.service';
import { ApplicationService } from './application.service';
import { InviteController, ServerController } from './server.controller';
import { ApplicationController, ServerListController } from './server-list.controller';
import { ServerListService } from './server-list.service';
import { ServerService } from './server.service';

@Module({
	imports: [IdpModule, NotificationModule],
	// The list first, or `servers/listed` would be read as the ID of a server.
	controllers: [ServerListController, ApplicationController, ServerController, InviteController],
	providers: [ServerService, ServerListService, ApplicationService, ApplicationNewsService],
	exports: [ServerService, ApplicationNewsService]
})
export class ServerModule {}
