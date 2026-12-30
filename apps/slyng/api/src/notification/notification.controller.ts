import { Body, Controller, Get, HttpException, Post, Put, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthedRequest } from '../auth/authed-request';
import { SkipServerAccess } from '../auth/server-access.decorator';
import {
	NotificationLevelSetDto,
	NotificationPreviewsDto,
	PushEndpointDto,
	PushSubscribeDto
} from '../dto';
import { NotificationService } from './notification.service';

/** The signed-in person's own notification settings and devices. */
@ApiTags('notifications')
@Controller('notifications')
@SkipServerAccess()
export class NotificationController {
	constructor(private readonly notifications: NotificationService) {}

	@Get()
	@ApiOperation({ summary: 'Your notification settings' })
	settings(@Req() req: AuthedRequest) {
		return this.notifications.settings(this.user(req).did);
	}

	@Put('previews')
	@ApiOperation({ summary: 'Show or hide message text in notifications' })
	previews(@Req() req: AuthedRequest, @Body() body: NotificationPreviewsDto) {
		return this.notifications.setPreviews(this.user(req).did, body.previews);
	}

	@Put('level')
	@ApiOperation({ summary: 'Choose what a server, channel or conversation notifies you about' })
	level(@Req() req: AuthedRequest, @Body() body: NotificationLevelSetDto) {
		return this.notifications.setLevel(this.user(req).did, body);
	}

	@Post('push')
	@ApiOperation({ summary: 'Send notifications to this browser' })
	async subscribe(@Req() req: AuthedRequest, @Body() body: PushSubscribeDto) {
		const { did, session_id } = this.user(req);
		if (!session_id) throw new HttpException('Not authenticated', 401);
		await this.notifications.subscribe(did, session_id, body);
		return { success: true };
	}

	@Post('push/remove')
	@ApiOperation({ summary: 'Stop sending notifications to this browser' })
	async unsubscribe(@Req() req: AuthedRequest, @Body() body: PushEndpointDto) {
		await this.notifications.unsubscribe(this.user(req).did, body.endpoint);
		return { success: true };
	}

	private user(req: AuthedRequest) {
		if (!req.user?.did) throw new HttpException('Not authenticated', 401);
		return req.user;
	}
}
