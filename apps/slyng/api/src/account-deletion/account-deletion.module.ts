import { Module } from '@nestjs/common';
import { IdpModule } from '../idp/idp.module';
import { MemberModule } from '../member/member.module';
import { RelationModule } from '../relation/relation.module';
import { AccountDeletionController } from './account-deletion.controller';
import { AccountDeletionService } from './account-deletion.service';

@Module({
	imports: [IdpModule, MemberModule, RelationModule],
	controllers: [AccountDeletionController],
	providers: [AccountDeletionService]
})
export class AccountDeletionModule {}
