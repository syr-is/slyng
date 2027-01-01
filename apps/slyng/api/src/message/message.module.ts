import { Module } from '@nestjs/common';
import { MessageController } from './message.controller';
import { PollController } from './poll.controller';
import { PollService } from './poll.service';
import { MessageMarksService } from './message-marks.service';
import { MessageService } from './message.service';
import { EncryptionModule } from '../encryption/encryption.module';
import { ThreadModule } from '../thread/thread.module';
import { NotificationModule } from '../notification/notification.module';
import { GrantsModule } from '../grants/grants.module';
import { EmbedService } from '../embed/embed.service';

@Module({
	imports: [NotificationModule, ThreadModule, EncryptionModule, GrantsModule],
	controllers: [MessageController, PollController],
	providers: [MessageService, MessageMarksService, PollService, EmbedService],
	exports: [MessageService]
})
export class MessageModule {}
