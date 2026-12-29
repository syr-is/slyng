import {
	Body,
	Controller,
	Get,
	HttpException,
	Param,
	Patch,
	Post,
	Query,
	Req
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ReportStatusSchema } from '@slyng/types';
import type { AuthedRequest } from '../auth/authed-request';
import { RequirePermission } from '../auth/require-permission.decorator';
import { PaginatedQuery, type PaginationOptions } from '../common/pagination';
import { ReportCloseDto, ReportCreateDto } from '../dto';
import { ReportService } from './report.service';

@ApiTags('reports')
@Controller()
export class ReportController {
	constructor(private readonly reports: ReportService) {}

	@Post('channels/:channelId/messages/:messageId/report')
	@RequirePermission('READ_MESSAGES')
	@ApiOperation({ summary: "Report a message to the server's moderators" })
	async reportMessage(
		@Param('channelId') channelId: string,
		@Param('messageId') messageId: string,
		@Body() body: ReportCreateDto,
		@Req() req: AuthedRequest
	) {
		await this.reports.reportMessage(channelId, messageId, this.actor(req), body);
		return { success: true };
	}

	@Post('servers/:serverId/members/:userId/report')
	@ApiOperation({ summary: "Report a person to the server's moderators (any member)" })
	async reportMember(
		@Param('serverId') serverId: string,
		@Param('userId') userId: string,
		@Body() body: ReportCreateDto,
		@Req() req: AuthedRequest
	) {
		await this.reports.reportMember(serverId, userId, this.actor(req), body);
		return { success: true };
	}

	@Get('servers/:serverId/reports')
	@RequirePermission('MANAGE_MESSAGES')
	@ApiOperation({ summary: 'List reports (paginated)' })
	list(
		@Param('serverId') serverId: string,
		@PaginatedQuery({ defaultLimit: 25 }) p: PaginationOptions,
		@Query('status') status?: string
	) {
		return this.reports.list(serverId, {
			...p,
			status: ReportStatusSchema.safeParse(status).data
		});
	}

	@Patch('servers/:serverId/reports/:reportId')
	@RequirePermission('MANAGE_MESSAGES')
	@ApiOperation({ summary: 'Mark a report resolved or dismissed' })
	close(
		@Param('serverId') serverId: string,
		@Param('reportId') reportId: string,
		@Body() body: ReportCloseDto,
		@Req() req: AuthedRequest
	) {
		return this.reports.close(serverId, reportId, this.actor(req), body);
	}

	private actor(req: AuthedRequest): string {
		if (!req.user?.id) throw new HttpException('Unauthorized', 401);
		return req.user.id;
	}
}
