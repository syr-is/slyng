import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { IdpModule } from '../idp/idp.module';
import { ConnectionsService } from './connections.service';
import { GrantsController } from './grants.controller';
import { GrantsService } from './grants.service';
import { SignaturesController } from './signatures.controller';
import { SignaturesService } from './signatures.service';
import { SigningService } from './signing.service';

/** Messages and bots use this, so it must not import them. */
@Module({
	imports: [AuthModule, IdpModule],
	controllers: [GrantsController, SignaturesController],
	providers: [GrantsService, ConnectionsService, SigningService, SignaturesService],
	exports: [GrantsService, ConnectionsService, SigningService]
})
export class GrantsModule {}
