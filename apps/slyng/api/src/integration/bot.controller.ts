import {
	Body,
	Controller,
	Delete,
	ForbiddenException,
	Get,
	HttpException,
	Param,
	Patch,
	Post,
	Query,
	Req
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthedRequest } from '../auth/authed-request';
import { RequirePermission } from '../auth/require-permission.decorator';
import { SkipServerAccess } from '../auth/server-access.decorator';
import { PaginatedQuery, type PaginationOptions } from '../common/pagination';
import { AddBotDto, CreateBotDto, CreateBotTokenDto, UpdateBotDto } from '../dto';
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
	@ApiOperation({ summary: 'Create a bot and its first token, which is only in this response' })
	create(@Body() body: CreateBotDto, @Req() req: AuthedRequest) {
		return this.bots.create(this.did(req), body);
	}

	@Get('bots/listed')
	@SkipServerAccess()
	@ApiOperation({
		summary: "The site's public bots (paginated, `q` searches name and description)"
	})
	listed(
		@PaginatedQuery() page: PaginationOptions,
		@Req() req: AuthedRequest,
		@Query('blocked') blocked?: string
	) {
		return this.bots.listed(this.did(req), blocked === 'true', page);
	}

	@Delete('bots/:did/listing')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Take a bot off the public list (admins of the site)' })
	async unlist(@Param('did') did: string, @Req() req: AuthedRequest) {
		await this.bots.setListBlocked(this.did(req), did, true);
		return { success: true };
	}

	@Post('bots/:did/listing')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Let its owner list a bot again (admins of the site)' })
	async allowListing(@Param('did') did: string, @Req() req: AuthedRequest) {
		await this.bots.setListBlocked(this.did(req), did, false);
		return { success: true };
	}

	@Patch('bots/:did')
	@SkipServerAccess()
	@ApiOperation({ summary: "Change a bot's profile or its install link" })
	update(@Param('did') did: string, @Body() body: UpdateBotDto, @Req() req: AuthedRequest) {
		return this.bots.update(this.did(req), did, body);
	}

	@Get('bots/:did/tokens')
	@SkipServerAccess()
	@ApiOperation({ summary: "A bot's tokens: names and dates, not the tokens" })
	tokens(@Param('did') did: string, @Req() req: AuthedRequest) {
		return this.bots.listTokens(this.did(req), did);
	}

	@Post('bots/:did/tokens')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Create another token, which is only in this response' })
	createToken(
		@Param('did') did: string,
		@Body() body: CreateBotTokenDto,
		@Req() req: AuthedRequest
	) {
		return this.bots.createToken(this.did(req), did, body.name);
	}

	@Delete('bots/:did/tokens/:tokenId')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Revoke one token and disconnect whatever uses it' })
	async revokeToken(
		@Param('did') did: string,
		@Param('tokenId') tokenId: string,
		@Req() req: AuthedRequest
	) {
		await this.bots.revokeToken(this.did(req), did, tokenId);
		return { success: true };
	}

	@Get('bots/:did/commands')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Commands a bot has registered (paginated)' })
	commands(
		@Param('did') did: string,
		@PaginatedQuery() page: PaginationOptions,
		@Req() req: AuthedRequest
	) {
		return this.bots.listCommands(this.did(req), did, page);
	}

	@Get('bots/:did/servers')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Servers a bot is in (paginated)' })
	servers(
		@Param('did') did: string,
		@PaginatedQuery() page: PaginationOptions,
		@Req() req: AuthedRequest
	) {
		return this.bots.listServers(this.did(req), did, page);
	}

	@Delete('bots/:did/servers/:serverId')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Take your bot out of a server' })
	async leave(
		@Param('did') did: string,
		@Param('serverId') serverId: string,
		@Req() req: AuthedRequest
	) {
		await this.bots.leaveServer(this.did(req), did, serverId);
		return { success: true };
	}

	@Get('bots/:did/install')
	@SkipServerAccess()
	@ApiOperation({ summary: 'What the install page shows, with the servers you manage' })
	install(@Param('did') did: string, @Req() req: AuthedRequest) {
		return this.bots.installView(this.did(req), did);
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
	@ApiOperation({ summary: 'Add a public bot, or one of yours, to a server' })
	async add(
		@Param('serverId') serverId: string,
		@Body() body: AddBotDto,
		@Req() req: AuthedRequest
	) {
		// The other routes here refuse bots by themselves, as they belong to no server.
		if (req.user?.bot) throw new ForbiddenException('Bots cannot do this');
		await this.bots.addToServer(this.did(req), body.did, serverId, BigInt(body.permissions ?? 0));
		return { success: true };
	}

	private did(req: AuthedRequest): string {
		if (!req.user?.did) throw new HttpException('Not authenticated', 401);
		return req.user.did;
	}
}
