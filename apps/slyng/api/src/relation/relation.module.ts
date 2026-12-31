import { Global, Module } from '@nestjs/common';
import { RelationController } from './relation.controller';
import { DmPolicyService } from './dm-policy.service';
import { DmRequestService } from './dm-request.service';
import { RelationService } from './relation.service';

@Global()
@Module({
	controllers: [RelationController],
	providers: [RelationService, DmPolicyService, DmRequestService],
	exports: [RelationService, DmPolicyService, DmRequestService]
})
export class RelationModule {}
