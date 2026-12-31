import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { IdpModule } from '../idp/idp.module';
import { VoiceModule } from '../voice/voice.module';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

@Module({
	imports: [AuthModule, IdpModule, VoiceModule],
	controllers: [DashboardController],
	providers: [DashboardService],
	exports: [DashboardService]
})
export class DashboardModule {}
