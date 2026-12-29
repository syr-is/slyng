import { Module } from '@nestjs/common';
import { MessageController } from './message.controller';
import { PollController } from './poll.controller';
import { PollService } from './poll.service';
import { MessageService } from './message.service';
import { EmbedService } from '../embed/embed.service';

@Module({
	controllers: [MessageController, PollController],
	providers: [MessageService, PollService, EmbedService],
	exports: [MessageService]
})
export class MessageModule {}
