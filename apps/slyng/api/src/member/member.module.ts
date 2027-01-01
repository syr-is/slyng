import { Module } from '@nestjs/common';
import { MemberController } from './member.controller';
import { MemberService } from './member.service';
import { GrantsModule } from '../grants/grants.module';
import { MessageModule } from '../message/message.module';

@Module({
	imports: [GrantsModule, MessageModule],
	controllers: [MemberController],
	providers: [MemberService],
	exports: [MemberService]
})
export class MemberModule {}
