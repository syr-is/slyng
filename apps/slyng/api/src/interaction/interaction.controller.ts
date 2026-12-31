import {
	Body,
	Controller,
	Delete,
	ForbiddenException,
	Get,
	Param,
	Patch,
	Post,
	Put,
	Req
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
	EditInteractionMessageSchema,
	FollowUpSchema,
	InteractionInputSchema,
	InteractionResponseSchema,
	SetCommandsSchema,
	type InteractionInput,
	type InteractionMessageBody,
	type InteractionResponse
} from '@slyng/types';
import { ZodValidationPipe } from 'nestjs-zod';
import type { AuthedRequest } from '../auth/authed-request';
import { RequirePermission } from '../auth/require-permission.decorator';
import { AllowBots } from '../auth/server-access.decorator';
import { dto } from '../dto';
import { CommandService } from './command.service';
import { InteractionService } from './interaction.service';

class SetCommandsDto extends dto(SetCommandsSchema) {}
class FollowUpDto extends dto(FollowUpSchema) {}
class EditInteractionMessageDto extends dto(EditInteractionMessageSchema) {}

function bot(req: AuthedRequest): string {
	if (!req.user?.bot) throw new ForbiddenException('Only bots can do this');
	return req.user.did;
}
function person(req: AuthedRequest): string {
	if (!req.user || req.user.bot) throw new ForbiddenException('Bots cannot do this');
	return req.user.did;
}

@ApiTags('commands')
@Controller()
export class CommandController {
	constructor(private readonly commands: CommandService) {}

	@Get('channels/:channelId/commands')
	@RequirePermission('READ_MESSAGES')
	@ApiOperation({ summary: 'The commands you can use in a channel' })
	available(@Param('channelId') channelId: string, @Req() req: AuthedRequest) {
		return this.commands.available(channelId, person(req));
	}

	@Get('commands')
	@AllowBots()
	@ApiOperation({ summary: "A bot's commands for everywhere" })
	list(@Req() req: AuthedRequest) {
		return this.commands.list(bot(req));
	}

	@Put('commands')
	@AllowBots()
	@ApiOperation({ summary: "Replace a bot's commands for everywhere" })
	replace(@Body() { commands }: SetCommandsDto, @Req() req: AuthedRequest) {
		return this.commands.replace(bot(req), undefined, commands);
	}

	/** Being on the server is enough: these are the bot's own. */
	@Get('servers/:serverId/commands')
	@ApiOperation({ summary: "A bot's commands for one server" })
	listForServer(@Param('serverId') serverId: string, @Req() req: AuthedRequest) {
		return this.commands.list(bot(req), serverId);
	}

	@Put('servers/:serverId/commands')
	@ApiOperation({ summary: "Replace a bot's commands for one server" })
	replaceForServer(
		@Param('serverId') serverId: string,
		@Body() { commands }: SetCommandsDto,
		@Req() req: AuthedRequest
	) {
		return this.commands.replace(bot(req), serverId, commands);
	}
}

@ApiTags('interactions')
@Controller()
export class InteractionController {
	constructor(private readonly interactions: InteractionService) {}

	/** Commands also need SEND_MESSAGES. Without it, the service finds none to use. */
	@Post('channels/:channelId/interactions')
	@RequirePermission('READ_MESSAGES')
	@ApiOperation({ summary: 'Use a command, button, menu or form' })
	use(
		@Param('channelId') channelId: string,
		@Body(new ZodValidationPipe(InteractionInputSchema)) input: InteractionInput,
		@Req() req: AuthedRequest
	) {
		return this.interactions.use(channelId, person(req), input);
	}

	@Post('interactions/:id/respond')
	@AllowBots()
	@ApiOperation({ summary: 'Answer an interaction, once' })
	respond(
		@Param('id') id: string,
		@Body(new ZodValidationPipe(InteractionResponseSchema)) response: InteractionResponse,
		@Req() req: AuthedRequest
	) {
		return this.interactions.respond(id, bot(req), response);
	}

	@Post('interactions/:id/messages')
	@AllowBots()
	@ApiOperation({ summary: 'Say more after answering' })
	followUp(@Param('id') id: string, @Body() body: FollowUpDto, @Req() req: AuthedRequest) {
		return this.interactions.followUp(id, bot(req), body.body, body.ephemeral);
	}

	@Patch('interactions/:id/messages/:messageId')
	@AllowBots()
	@ApiOperation({ summary: 'Change an answer, or fill in a deferred one (`@original`)' })
	edit(
		@Param('id') id: string,
		@Param('messageId') messageId: string,
		@Body() { body }: EditInteractionMessageDto,
		@Req() req: AuthedRequest
	) {
		return this.interactions.edit(id, bot(req), messageId, body as InteractionMessageBody);
	}

	@Delete('interactions/:id/messages/:messageId')
	@AllowBots()
	@ApiOperation({ summary: 'Take an answer back' })
	async remove(
		@Param('id') id: string,
		@Param('messageId') messageId: string,
		@Req() req: AuthedRequest
	) {
		await this.interactions.remove(id, bot(req), messageId);
		return { success: true };
	}
}
