import {
	Body,
	Controller,
	Delete,
	ForbiddenException,
	Get,
	Param,
	Post,
	Req
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthedRequest } from '../auth/authed-request';
import { SkipServerAccess } from '../auth/server-access.decorator';
import type { SigningDevice } from '@slyng/types';
import { hashToken } from '../common/access-token';
import { DeviceGrantDto } from '../dto';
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

	@Get('devices')
	@ApiOperation({ summary: 'Your devices that sign what you do' })
	async devices(@Req() req: AuthedRequest): Promise<SigningDevice[]> {
		const did = person(req);
		const current = req.user?.session_id && hashToken(req.user.session_id);
		return (await this.grants.devicesOf(did)).map((row) => ({
			grant_id: row.grant_id,
			name: row.name ?? '',
			current: row.session_hash === current,
			created_at: new Date(row.created_at).toISOString(),
			last_used_at: row.last_used_at ? new Date(row.last_used_at).toISOString() : null
		}));
	}

	@Post('devices')
	@ApiOperation({ summary: 'Let a key of this device sign for you, until you sign out' })
	async addDevice(@Body() body: DeviceGrantDto, @Req() req: AuthedRequest) {
		const did = person(req);
		const session_id = req.user?.session_id;
		if (!session_id) throw new ForbiddenException('This needs a session');
		return { grant: await this.grants.createDeviceGrant({ did, session_id, ...body }) };
	}

	@Delete('devices/:grantId')
	@ApiOperation({ summary: 'Sign one of your devices out, and end its key' })
	async endDevice(@Param('grantId') grantId: string, @Req() req: AuthedRequest) {
		await this.grants.endDevice(person(req), grantId);
		return { success: true };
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
