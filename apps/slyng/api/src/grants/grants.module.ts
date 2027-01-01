import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { IdpModule } from '../idp/idp.module';
import { ConnectionsService } from './connections.service';
import { GrantsController } from './grants.controller';
import { GrantsService } from './grants.service';

/** Messages and bots use this, so it must not import them. */
@Module({
	imports: [AuthModule, IdpModule],
	controllers: [GrantsController],
	providers: [GrantsService, ConnectionsService],
	exports: [GrantsService, ConnectionsService]
})
export class GrantsModule {}
