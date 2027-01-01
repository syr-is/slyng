import { Module } from '@nestjs/common';
import { AccountDeletionModule } from '../account-deletion/account-deletion.module';
import { AuthModule } from '../auth/auth.module';
import { BotTeamModule } from '../bot-team/bot-team.module';
import { IdpModule } from '../idp/idp.module';
import { IntegrationModule } from '../integration/integration.module';
import { ServerModule } from '../server/server.module';
import { VoiceModule } from '../voice/voice.module';
import { BotClockService } from './bot-clock.service';
import { SandboxController } from './sandbox.controller';
import { SandboxService } from './sandbox.service';
import { StatusService } from './status.service';
import { TestServerService } from './test-server.service';

/** Sandboxes of bots, and what goes from one of them to another or to the live bot. */
@Module({
	imports: [
		AuthModule,
		IdpModule,
		AccountDeletionModule,
		BotTeamModule,
		IntegrationModule,
		ServerModule,
		VoiceModule
	],
	controllers: [SandboxController],
	providers: [SandboxService, TestServerService, StatusService, BotClockService]
})
export class BotSandboxModule {}
