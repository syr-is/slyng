import { Module } from '@nestjs/common';
import { IdpModule } from '../idp/idp.module';
import { ConversationEncryptionController, DeviceController } from './encryption.controller';
import { EncryptionService } from './encryption.service';

@Module({
	imports: [IdpModule],
	controllers: [DeviceController, ConversationEncryptionController],
	providers: [EncryptionService],
	exports: [EncryptionService]
})
export class EncryptionModule {}
