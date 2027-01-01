import {
	Body,
	Controller,
	Delete,
	Get,
	HttpException,
	Param,
	Patch,
	Post,
	Put,
	Query,
	Req
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Signable } from '../auth/acting-gate';
import type { AuthedRequest } from '../auth/authed-request';
import { RequirePermission } from '../auth/require-permission.decorator';
import { PaginatedQuery, type PaginationOptions } from '../common/pagination';
import { CreateThreadDto, UpdateThreadDto } from '../dto';
import { ThreadService } from './thread.service';

/**
 * `:channelId` is the parent channel in `/threads`, and the thread itself in
 * `/thread`. The guards read the same permissions for both.
 */
@ApiTags('threads')
@Controller()
export class ThreadController {
	constructor(private readonly threads: ThreadService) {}

	/** Membership is enough here: the list only holds what the caller may read. */
	@Get('servers/:serverId/threads')
	@ApiOperation({ summary: 'Active threads you follow on a server' })
	followed(@Param('serverId') serverId: string, @Req() req: AuthedRequest) {
		return this.threads.followed(serverId, this.did(req));
	}

	@Get('channels/:channelId/threads')
	@RequirePermission('READ_MESSAGES')
	@ApiOperation({ summary: 'Active or archived threads in a channel' })
	list(
		@Param('channelId') channelId: string,
		@Query('archived') archived: string | undefined,
		@PaginatedQuery() page: PaginationOptions
	) {
		return this.threads.list(channelId, archived === 'true', page);
	}

	@Post('channels/:channelId/threads')
	@Signable('CreateThread')
	@RequirePermission('SEND_MESSAGES')
	@ApiOperation({ summary: 'Start a thread from a message' })
	create(
		@Param('channelId') channelId: string,
		@Body() body: CreateThreadDto,
		@Req() req: AuthedRequest
	) {
		return this.threads.create(channelId, this.did(req), body);
	}

	@Get('channels/:channelId/thread')
	@RequirePermission('READ_MESSAGES')
	@ApiOperation({ summary: 'One thread' })
	get(@Param('channelId') threadId: string, @Req() req: AuthedRequest) {
		return this.threads.get(threadId, this.did(req));
	}

	@Patch('channels/:channelId/thread')
	@Signable('UpdateThread')
	@RequirePermission('SEND_MESSAGES')
	@ApiOperation({ summary: 'Rename, archive or reopen a thread' })
	update(
		@Param('channelId') threadId: string,
		@Body() body: UpdateThreadDto,
		@Req() req: AuthedRequest
	) {
		return this.threads.update(threadId, this.did(req), body);
	}

	@Put('channels/:channelId/thread/follow')
	@RequirePermission('READ_MESSAGES')
	@ApiOperation({ summary: 'Follow a thread' })
	follow(@Param('channelId') threadId: string, @Req() req: AuthedRequest) {
		return this.threads.follow(threadId, this.did(req));
	}

	@Delete('channels/:channelId/thread/follow')
	@RequirePermission('READ_MESSAGES')
	@ApiOperation({ summary: 'Stop following a thread' })
	unfollow(@Param('channelId') threadId: string, @Req() req: AuthedRequest) {
		return this.threads.unfollow(threadId, this.did(req));
	}

	@Post('channels/:channelId/thread/read')
	@RequirePermission('READ_MESSAGES')
	@ApiOperation({ summary: 'Mark a thread you follow as read' })
	async read(@Param('channelId') threadId: string, @Req() req: AuthedRequest) {
		await this.threads.markRead(threadId, this.did(req));
		return { success: true };
	}

	private did(req: AuthedRequest): string {
		if (!req.user?.did) throw new HttpException('Not authenticated', 401);
		return req.user.did;
	}
}
