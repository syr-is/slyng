import { Global, Module } from '@nestjs/common';
import { RelationController } from './relation.controller';
import { DmPolicyService } from './dm-policy.service';
import { RelationService } from './relation.service';

@Global()
@Module({
	controllers: [RelationController],
	providers: [RelationService, DmPolicyService],
	exports: [RelationService, DmPolicyService]
})
export class RelationModule {}
