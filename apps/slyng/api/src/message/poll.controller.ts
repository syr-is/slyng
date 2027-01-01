import { Body, Controller, Get, HttpException, Param, Post, Put, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Signable } from '../auth/acting-gate';
import type { AuthedRequest } from '../auth/authed-request';
import { RequirePermission } from '../auth/require-permission.decorator';
import { PaginatedQuery, type PaginationOptions } from '../common/pagination';
import { PollCreateDto, PollVoteDto } from '../dto';
import { SigningService } from '../grants/signing.service';
import { PollService } from './poll.service';

@ApiTags('polls')
@Controller('channels/:channelId/polls')
export class PollController {
	constructor(
		private readonly polls: PollService,
		private readonly signing: SigningService
	) {}

	@Post()
	@RequirePermission('CREATE_POLLS')
	@ApiOperation({ summary: 'Post a poll' })
	create(
		@Param('channelId') channelId: string,
		@Body() body: PollCreateDto,
		@Req() req: AuthedRequest
	) {
		return this.polls.create(channelId, this.user(req), body, this.signing.for(req));
	}

	@Put(':messageId/vote')
	@Signable('VotePoll')
	@RequirePermission('ADD_REACTIONS')
	@ApiOperation({ summary: 'Set your vote, or take it back with an empty list' })
	vote(
		@Param('channelId') channelId: string,
		@Param('messageId') messageId: string,
		@Body() body: PollVoteDto,
		@Req() req: AuthedRequest
	) {
		return this.polls.vote(channelId, messageId, this.user(req), body.options);
	}

	@Post(':messageId/end')
	@RequirePermission('READ_MESSAGES')
	@ApiOperation({ summary: 'End a poll early (its author, or MANAGE_MESSAGES)' })
	async end(
		@Param('channelId') channelId: string,
		@Param('messageId') messageId: string,
		@Req() req: AuthedRequest
	) {
		await this.polls.end(channelId, messageId, this.user(req));
		return { success: true };
	}

	@Get(':messageId/voters')
	@RequirePermission('READ_MESSAGES')
	@ApiOperation({ summary: 'Who picked an option (refused for anonymous polls)' })
	voters(
		@Param('messageId') messageId: string,
		@Query('option') option: string,
		@PaginatedQuery() page: PaginationOptions
	) {
		return this.polls.voters(messageId, option ?? '', page);
	}

	private user(req: AuthedRequest): string {
		if (!req.user?.id) throw new HttpException('Unauthorized', 401);
		return req.user.id;
	}
}
