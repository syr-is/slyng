import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MessageModule } from '../message/message.module';
import { CommandStore } from './command.repository';
import { CommandService } from './command.service';
import { CommandController, InteractionController } from './interaction.controller';
import { InteractionService } from './interaction.service';

@Module({
	imports: [AuthModule, MessageModule],
	controllers: [CommandController, InteractionController],
	providers: [CommandStore, CommandService, InteractionService],
	exports: [CommandService]
})
export class InteractionModule {}
