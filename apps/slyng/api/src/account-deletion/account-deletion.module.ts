import { Module } from '@nestjs/common';
import { GrantsModule } from '../grants/grants.module';
import { GroupModule } from '../group/group.module';
import { IdpModule } from '../idp/idp.module';
import { MemberModule } from '../member/member.module';
import { RelationModule } from '../relation/relation.module';
import { AccountDeletionController } from './account-deletion.controller';
import { AccountDeletionService } from './account-deletion.service';

@Module({
	imports: [IdpModule, MemberModule, RelationModule, GroupModule, GrantsModule],
	controllers: [AccountDeletionController],
	providers: [AccountDeletionService],
	exports: [AccountDeletionService]
})
export class AccountDeletionModule {}
