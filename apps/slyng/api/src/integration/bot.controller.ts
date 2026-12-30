import {
	Body,
	Controller,
	Delete,
	Get,
	HttpException,
	Param,
	Patch,
	Post,
	Req
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthedRequest } from '../auth/authed-request';
import { RequirePermission } from '../auth/require-permission.decorator';
import { SkipServerAccess } from '../auth/server-access.decorator';
import { AddBotDto, CreateBotDto, UpdateBotDto } from '../dto';
import { BotService } from './bot.service';

@ApiTags('bots')
@Controller()
export class BotController {
	constructor(private readonly bots: BotService) {}

	@Get('bots')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Your bots' })
	list(@Req() req: AuthedRequest) {
		return this.bots.list(this.did(req));
	}

	@Post('bots')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Create a bot. The token is only in this response.' })
	create(@Body() body: CreateBotDto, @Req() req: AuthedRequest) {
		return this.bots.create(this.did(req), body);
	}

	@Patch('bots/:did')
	@SkipServerAccess()
	@ApiOperation({ summary: "Change a bot's name or picture" })
	update(@Param('did') did: string, @Body() body: UpdateBotDto, @Req() req: AuthedRequest) {
		return this.bots.update(this.did(req), did, body);
	}

	@Post('bots/:did/token')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Replace the token' })
	renewToken(@Param('did') did: string, @Req() req: AuthedRequest) {
		return this.bots.renewToken(this.did(req), did);
	}

	@Delete('bots/:did')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Delete a bot' })
	async delete(@Param('did') did: string, @Req() req: AuthedRequest) {
		await this.bots.delete(this.did(req), did);
		return { success: true };
	}

	@Post('servers/:serverId/bots')
	@RequirePermission('MANAGE_SERVER')
	@ApiOperation({ summary: 'Add one of your bots to a server' })
	add(@Param('serverId') serverId: string, @Body() body: AddBotDto, @Req() req: AuthedRequest) {
		return this.bots.addToServer(this.did(req), body.did, serverId);
	}

	private did(req: AuthedRequest): string {
		if (!req.user?.did) throw new HttpException('Not authenticated', 401);
		return req.user.did;
	}
}
