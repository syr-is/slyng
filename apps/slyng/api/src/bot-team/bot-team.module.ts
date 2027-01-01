import { Module } from '@nestjs/common';
import { GrantsModule } from '../grants/grants.module';
import { MemberModule } from '../member/member.module';
import { NotificationModule } from '../notification/notification.module';
import { BotLeaversService } from './bot-leavers.service';
import { BotInvitationController, BotTeamController } from './bot-team.controller';
import { BotTeamService } from './bot-team.service';
import { BotTesterService } from './bot-tester.service';

/** People who make bots together, and the testers of their sandboxes. */
@Module({
	imports: [GrantsModule, MemberModule, NotificationModule],
	controllers: [BotTeamController, BotInvitationController],
	providers: [BotTeamService, BotTesterService, BotLeaversService],
	exports: [BotTeamService, BotTesterService, BotLeaversService]
})
export class BotTeamModule {}
