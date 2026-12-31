import { Module } from '@nestjs/common';
import { ChannelController } from './channel.controller';
import { ChannelService } from './channel.service';
import { ThreadModule } from '../thread/thread.module';
import { DashboardModule } from '../dashboard/dashboard.module';
import { MessageModule } from '../message/message.module';

@Module({
	imports: [MessageModule, ThreadModule, DashboardModule],
	controllers: [ChannelController],
	providers: [ChannelService],
	exports: [ChannelService]
})
export class ChannelModule {}
