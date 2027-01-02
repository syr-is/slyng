import { Module } from '@nestjs/common';
import { MemberController } from './member.controller';
import { MemberService } from './member.service';
import { GrantsModule } from '../grants/grants.module';
import { MessageModule } from '../message/message.module';
import { ServerModule } from '../server/server.module';

@Module({
	imports: [GrantsModule, MessageModule, ServerModule],
	controllers: [MemberController],
	providers: [MemberService],
	exports: [MemberService]
})
export class MemberModule {}
