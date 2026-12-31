import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { VoiceModule } from '../voice/voice.module';
import { BotApiService } from './bot-api.service';
import { SightService } from './sight.service';

@Module({
	imports: [AuthModule, VoiceModule],
	providers: [BotApiService, SightService]
})
export class BotApiModule {}
