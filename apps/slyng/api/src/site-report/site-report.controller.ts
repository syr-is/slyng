import {
	Body,
	Controller,
	Get,
	HttpException,
	Param,
	Patch,
	Post,
	Query,
	Req,
	UseGuards
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { ReportStatusSchema } from '@slyng/types';
import type { AuthedRequest } from '../auth/authed-request';
import { SkipServerAccess } from '../auth/server-access.decorator';
import { PaginatedQuery, type PaginationOptions } from '../common/pagination';
import { ReportCloseDto, SiteReportCreateDto } from '../dto';
import { SiteReportService } from './site-report.service';

@ApiTags('site-reports')
@Controller('site-reports')
@SkipServerAccess()
export class SiteReportController {
	constructor(private readonly reports: SiteReportService) {}

	@Post()
	@UseGuards(ThrottlerGuard)
	@Throttle({ default: { limit: 10, ttl: 60_000 } })
	@ApiOperation({ summary: 'Report a post or a listed server to the admins of the site' })
	async create(@Req() req: AuthedRequest, @Body() body: SiteReportCreateDto) {
		await this.reports.create(this.did(req), body);
		return { success: true };
	}

	@Get()
	@ApiOperation({ summary: 'Reports to the admins of the site, for them (paginated)' })
	list(
		@Req() req: AuthedRequest,
		@PaginatedQuery({ defaultLimit: 25 }) page: PaginationOptions,
		@Query('status') status?: string
	) {
		return this.reports.list(this.did(req), {
			...page,
			status: ReportStatusSchema.safeParse(status).data
		});
	}

	@Patch(':reportId')
	@ApiOperation({ summary: 'Mark a report resolved or dismissed (admins of the site)' })
	async close(
		@Req() req: AuthedRequest,
		@Param('reportId') reportId: string,
		@Body() body: ReportCloseDto
	) {
		await this.reports.close(this.did(req), reportId, body.status);
		return { success: true };
	}

	private did(req: AuthedRequest): string {
		if (!req.user?.did) throw new HttpException('Not authenticated', 401);
		return req.user.did;
	}
}
