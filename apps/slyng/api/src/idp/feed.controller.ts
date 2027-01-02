import {
	Controller,
	Delete,
	ForbiddenException,
	Get,
	HttpException,
	Param,
	Post,
	Query,
	Req
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthedRequest } from '../auth/authed-request';
import { SkipServerAccess } from '../auth/server-access.decorator';
import { FeedService } from './feed.service';
import { InstanceAdminService } from './instance-admin.service';

/** Posts of this site in lists. All of it is for people who are signed in. */
@ApiTags('feed')
@Controller()
@SkipServerAccess()
export class FeedController {
	constructor(
		private readonly feed: FeedService,
		private readonly admins: InstanceAdminService
	) {}

	@Get('feed')
	@ApiOperation({ summary: 'Posts of people on this site that you follow, and your own' })
	home(
		@Req() req: AuthedRequest,
		@Query('cursor') cursor?: string,
		@Query('limit') limit?: string
	) {
		return this.feed.home(this.did(req), cursor, Number(limit));
	}

	@Get('feed/explore')
	@ApiOperation({ summary: 'All public posts of this site' })
	explore(
		@Req() req: AuthedRequest,
		@Query('cursor') cursor?: string,
		@Query('limit') limit?: string
	) {
		return this.feed.explore(this.did(req), cursor, Number(limit));
	}

	@Get('feed/suggestions')
	@ApiOperation({ summary: 'People on this site who posted lately, to follow' })
	suggestions(@Req() req: AuthedRequest) {
		return this.feed.suggestions(this.did(req));
	}

	@Get('feed/posts/:did/:id')
	@ApiOperation({ summary: 'One public post as the lists have it' })
	one(@Req() req: AuthedRequest, @Param('did') did: string, @Param('id') id: string) {
		return this.feed.one(this.did(req), did, id);
	}

	@Get('tags/popular')
	@ApiOperation({ summary: 'The most used hashtags of the last seven days' })
	popular(@Req() req: AuthedRequest) {
		return this.feed.popularTags(this.did(req));
	}

	@Get('tags/:tag')
	@ApiOperation({ summary: 'Public posts of this site with a hashtag' })
	tagged(
		@Req() req: AuthedRequest,
		@Param('tag') tag: string,
		@Query('cursor') cursor?: string,
		@Query('limit') limit?: string
	) {
		return this.feed.tagged(this.did(req), tag, cursor, Number(limit));
	}

	@Get('posts/mentions')
	@ApiOperation({ summary: 'Posts that mention you' })
	mentions(
		@Req() req: AuthedRequest,
		@Query('cursor') cursor?: string,
		@Query('limit') limit?: string
	) {
		return this.feed.mentionsOf(this.did(req), cursor, Number(limit));
	}

	@Post('posts/:did/:id/hidden')
	@ApiOperation({ summary: 'Hide a public post from everyone but its author (admins of the site)' })
	hide(@Req() req: AuthedRequest, @Param('did') did: string, @Param('id') id: string) {
		return this.setHidden(req, did, id, true);
	}

	@Delete('posts/:did/:id/hidden')
	@ApiOperation({ summary: 'Show a hidden post again (admins of the site)' })
	show(@Req() req: AuthedRequest, @Param('did') did: string, @Param('id') id: string) {
		return this.setHidden(req, did, id, false);
	}

	private async setHidden(req: AuthedRequest, did: string, id: string, hidden: boolean) {
		const admin = this.did(req);
		if (!(await this.admins.isAdmin(admin))) throw new ForbiddenException('Instance admin only');
		await this.feed.setHidden(admin, did, id, hidden);
		return { success: true };
	}

	private did(req: AuthedRequest): string {
		if (!req.user?.did) throw new HttpException('Not authenticated', 401);
		return req.user.did;
	}
}
