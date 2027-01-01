import {
	Body,
	Controller,
	Delete,
	ForbiddenException,
	Get,
	HttpCode,
	Param,
	Post,
	Req,
	Res
} from '@nestjs/common';
import { ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
	DashboardAnswerSchema,
	DashboardStatementSchema,
	DashboardTicketSchema,
	OpenDashboardSchema
} from '@slyng/types';
import type { Response } from 'express';
import type { AuthedRequest, AuthedUser } from '../auth/authed-request';
import { Public } from '../auth/public.decorator';
import { RequirePermission } from '../auth/require-permission.decorator';
import { SkipServerAccess } from '../auth/server-access.decorator';
import { dto } from '../dto';
import { DashboardService } from './dashboard.service';
import { FRAME_PAGE, frameHeaders } from './frame-page';

class OpenDashboardDto extends dto(OpenDashboardSchema) {}
class DashboardTicketDto extends dto(DashboardTicketSchema) {}
class DashboardStatementDto extends dto(DashboardStatementSchema) {}
class DashboardAnswerDto extends dto(DashboardAnswerSchema) {}

function person(req: AuthedRequest): AuthedUser {
	if (!req.user || req.user.bot) throw new ForbiddenException('Bots cannot do this');
	return req.user;
}

@ApiTags('dashboards')
@Controller()
export class DashboardController {
	constructor(private readonly dashboards: DashboardService) {}

	@Get('servers/:serverId/dashboards')
	@RequirePermission('MANAGE_CHANNELS')
	@ApiOperation({ summary: 'Bots in a server whose dashboard can have a channel' })
	choices(@Param('serverId') serverId: string) {
		return this.dashboards.choices(serverId);
	}

	@Get('channels/:channelId/dashboards')
	@RequirePermission('READ_MESSAGES')
	@ApiOperation({ summary: 'Dashboards you can open in this channel, call or conversation' })
	openable(@Param('channelId') channelId: string, @Req() req: AuthedRequest) {
		return this.dashboards.openable(person(req).did, channelId);
	}

	@Post('channels/:channelId/dashboards/open')
	@RequirePermission('READ_MESSAGES')
	@ApiOperation({ summary: 'Open a dashboard: a page of the site, with a ticket for it' })
	open(
		@Param('channelId') channelId: string,
		@Body() body: OpenDashboardDto,
		@Req() req: AuthedRequest
	) {
		return this.dashboards.open(person(req), channelId, body.bot_did, body.origin);
	}

	@Get('dashboards/shared')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Bots whose dashboards are told who you are' })
	shared(@Req() req: AuthedRequest) {
		return this.dashboards.sharedWith(person(req).did);
	}

	@Delete('dashboards/shared/:did')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Stop telling a dashboard who you are' })
	async unshare(@Param('did') did: string, @Req() req: AuthedRequest) {
		await this.dashboards.setSharing(person(req).did, did, 'profile', false);
		return { success: true };
	}

	@Delete('dashboards/shared/:did/friends')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Stop telling a dashboard who your friends are' })
	async unshareFriends(@Param('did') did: string, @Req() req: AuthedRequest) {
		await this.dashboards.setSharing(person(req).did, did, 'friends', false);
		return { success: true };
	}

	// ── For the page around a dashboard. It has no session, only a ticket. ──

	@Public()
	@Get('dashboards/frame/:did')
	@ApiExcludeEndpoint()
	async frame(@Param('did') did: string, @Res() res: Response) {
		const origin = await this.dashboards.frameOrigin(did);
		res
			.status(origin ? 200 : 404)
			.set(frameHeaders(origin))
			.send(FRAME_PAGE);
	}

	@Public()
	@Post('dashboards/session')
	@HttpCode(200)
	@ApiOperation({ summary: 'Trade a ticket for the right to ask for statements' })
	trade(@Body() { ticket }: DashboardTicketDto) {
		return this.dashboards.trade(ticket);
	}

	@Public()
	@Post('dashboards/statement')
	@HttpCode(200)
	@ApiOperation({ summary: 'A signed statement about who opened the dashboard' })
	statement(@Body() { grant, nonce }: DashboardStatementDto) {
		return this.dashboards.statement(grant, nonce);
	}

	@Public()
	@Post('dashboards/profile')
	@HttpCode(200)
	@ApiOperation({ summary: 'Agree or refuse to tell the dashboard who you are' })
	async profile(@Body() { grant, share }: DashboardAnswerDto) {
		await this.dashboards.answer(grant, 'profile', share);
		return { success: true };
	}

	@Public()
	@Post('dashboards/friends')
	@HttpCode(200)
	@ApiOperation({
		summary: 'Agree or refuse to tell the dashboard who your friends are, and with that who you are'
	})
	async friends(@Body() { grant, share }: DashboardAnswerDto) {
		await this.dashboards.answer(grant, 'friends', share);
		return { success: true };
	}
}
