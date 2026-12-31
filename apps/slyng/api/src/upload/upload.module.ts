import { Module } from '@nestjs/common';
import { UploadController } from './upload.controller';
import { UploadService } from './upload.service';
import { AuthModule } from '../auth/auth.module';
import { IdpModule } from '../idp/idp.module';

@Module({
	// IdpModule exports InstanceConfigService — the platform-wide per-file cap.
	imports: [IdpModule, AuthModule],
	controllers: [UploadController],
	providers: [UploadService],
	exports: [UploadService]
})
export class UploadModule {}
