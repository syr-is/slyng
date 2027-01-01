import { Controller, Get, Param, Req, UnauthorizedException } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthedRequest } from '../auth/authed-request';
import { RequirePermission } from '../auth/require-permission.decorator';
import { SignaturesService } from './signatures.service';

function viewer(req: AuthedRequest): string {
	if (!req.user) throw new UnauthorizedException();
	return req.user.did;
}

@ApiTags('signatures')
@Controller()
export class SignaturesController {
	constructor(private readonly signatures: SignaturesService) {}

	@Get('channels/:channelId/messages/:messageId/signature')
	@RequirePermission('READ_MESSAGES')
	@ApiOperation({ summary: 'Who signed a message, and whether that holds up' })
	ofMessage(
		@Param('channelId') channelId: string,
		@Param('messageId') messageId: string,
		@Req() req: AuthedRequest
	) {
		return this.signatures.ofMessage(channelId, messageId, viewer(req));
	}

	@Get('servers/:serverId/audit-log/:entryId/signature')
	@RequirePermission('VIEW_AUDIT_LOG')
	@ApiOperation({ summary: 'Who signed what an audit log entry is about' })
	ofEntry(
		@Param('serverId') serverId: string,
		@Param('entryId') entryId: string,
		@Req() req: AuthedRequest
	) {
		return this.signatures.ofEntry(serverId, entryId, viewer(req));
	}
}
