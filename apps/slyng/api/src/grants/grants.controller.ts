import { Controller, Delete, ForbiddenException, Get, Param, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthedRequest } from '../auth/authed-request';
import { SkipServerAccess } from '../auth/server-access.decorator';
import { ConnectionsService } from './connections.service';
import { GrantsService } from './grants.service';

function person(req: AuthedRequest): string {
	if (!req.user || req.user.bot) throw new ForbiddenException('Bots cannot do this');
	return req.user.did;
}

@ApiTags('connections')
@Controller('connections')
@SkipServerAccess()
export class GrantsController {
	constructor(
		private readonly connections: ConnectionsService,
		private readonly grants: GrantsService
	) {}

	@Get()
	@ApiOperation({ summary: 'The bots and websites you approved, and what they may do' })
	list(@Req() req: AuthedRequest) {
		return this.connections.list(person(req));
	}

	@Delete('grants/:grantId')
	@ApiOperation({ summary: 'End one thing a bot may do for you' })
	async endGrant(@Param('grantId') grantId: string, @Req() req: AuthedRequest) {
		await this.grants.endOne(person(req), grantId);
		return { success: true };
	}

	@Delete(':id')
	@ApiOperation({ summary: 'Remove a bot or website, with everything it may do for you' })
	async remove(@Param('id') id: string, @Req() req: AuthedRequest) {
		await this.grants.removeConnection(person(req), id);
		return { success: true };
	}
}
