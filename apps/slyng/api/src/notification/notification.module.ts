import { Module } from '@nestjs/common';
import { IdpModule } from '../idp/idp.module';
import { NotificationController } from './notification.controller';
import { NotificationService } from './notification.service';
import { PushSenderService } from './push-sender.service';

@Module({
	imports: [IdpModule],
	controllers: [NotificationController],
	providers: [NotificationService, PushSenderService],
	exports: [NotificationService]
})
export class NotificationModule {}
