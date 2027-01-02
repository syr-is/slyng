import {
	Body,
	Controller,
	Delete,
	Get,
	HttpCode,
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
import { ApplicationStatusSchema } from '@slyng/types';
import type { AuthedRequest } from '../auth/authed-request';
import { RequirePermission } from '../auth/require-permission.decorator';
import { SkipServerAccess } from '../auth/server-access.decorator';
import { PaginatedQuery, type PaginationOptions } from '../common/pagination';
import { ApplicationCreateDto, ApplicationDecisionDto, ServerListingDto } from '../dto';
import { ApplicationService } from './application.service';
import { ServerListService } from './server-list.service';

const actor = (req: AuthedRequest): string => {
	if (!req.user?.id) throw new HttpException('Unauthorized', 401);
	return req.user.id;
};

/** Registered before `ServerController`, whose `:serverId` would take `listed` for a server. */
@ApiTags('servers')
@Controller('servers')
export class ServerListController {
	constructor(private readonly list: ServerListService) {}

	@Get('listed')
	@SkipServerAccess()
	@ApiOperation({
		summary: "The site's public servers (paginated, `q` searches name, description and tags)"
	})
	listed(
		@PaginatedQuery({ defaultLimit: 24 }) page: PaginationOptions,
		@Req() req: AuthedRequest,
		@Query('tag') tag?: string,
		@Query('blocked') blocked?: string
	) {
		return this.list.listed(actor(req), blocked === 'true', {
			...page,
			tag: typeof tag === 'string' ? tag : undefined
		});
	}

	@Get(':serverId/listing')
	@RequirePermission('MANAGE_SERVER')
	@ApiOperation({ summary: 'How a server can be found, and whether people have to apply' })
	listing(@Param('serverId') serverId: string) {
		return this.list.listing(serverId);
	}

	@Patch(':serverId/listing')
	@RequirePermission('MANAGE_SERVER')
	@ApiOperation({ summary: 'Put a server on the public list, or make people apply' })
	setListing(
		@Param('serverId') serverId: string,
		@Body() body: ServerListingDto,
		@Req() req: AuthedRequest
	) {
		return this.list.setListing(actor(req), serverId, body);
	}

	@Delete(':serverId/listing')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Take a server off the public list (admins of the site)' })
	async unlist(@Param('serverId') serverId: string, @Req() req: AuthedRequest) {
		await this.list.setBlocked(actor(req), serverId, true);
		return { success: true };
	}

	@Post(':serverId/listing')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Allow a server on the list again (admins of the site)' })
	async allowListing(@Param('serverId') serverId: string, @Req() req: AuthedRequest) {
		await this.list.setBlocked(actor(req), serverId, false);
		return { success: true };
	}

	@Post(':serverId/join')
	@SkipServerAccess()
	@HttpCode(200)
	@ApiOperation({ summary: 'Join a server on the public list, or get the questions to answer' })
	join(@Param('serverId') serverId: string, @Req() req: AuthedRequest) {
		return this.list.join(actor(req), serverId);
	}
}

@ApiTags('applications')
@Controller()
export class ApplicationController {
	constructor(private readonly applications: ApplicationService) {}

	@Get('users/@me/applications')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Your latest application to each server' })
	mine(@Req() req: AuthedRequest) {
		return this.applications.mine(actor(req));
	}

	@Post('servers/:serverId/applications')
	@SkipServerAccess()
	@UseGuards(ThrottlerGuard)
	@Throttle({ default: { limit: 10, ttl: 60_000 } })
	@ApiOperation({ summary: 'Apply to join a server' })
	apply(
		@Param('serverId') serverId: string,
		@Body() body: ApplicationCreateDto,
		@Req() req: AuthedRequest
	) {
		return this.applications.apply(actor(req), serverId, body);
	}

	@Delete('servers/:serverId/applications/@me')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Withdraw your application' })
	async withdraw(@Param('serverId') serverId: string, @Req() req: AuthedRequest) {
		await this.applications.withdraw(actor(req), serverId);
		return { success: true };
	}

	@Get('servers/:serverId/applications')
	@RequirePermission('REVIEW_APPLICATIONS')
	@ApiOperation({ summary: 'Applications to join (paginated)' })
	list(
		@Param('serverId') serverId: string,
		@PaginatedQuery({ defaultLimit: 25 }) page: PaginationOptions,
		@Req() req: AuthedRequest,
		@Query('status') status?: string
	) {
		return this.applications.list(actor(req), serverId, {
			...page,
			status: ApplicationStatusSchema.safeParse(status).data
		});
	}

	@Post('servers/:serverId/applications/:applicationId/answer')
	@RequirePermission('REVIEW_APPLICATIONS')
	@HttpCode(200)
	@ApiOperation({ summary: 'Accept or decline an application' })
	answer(
		@Param('serverId') serverId: string,
		@Param('applicationId') applicationId: string,
		@Body() body: ApplicationDecisionDto,
		@Req() req: AuthedRequest
	) {
		return this.applications.answer(actor(req), serverId, applicationId, body);
	}
}
