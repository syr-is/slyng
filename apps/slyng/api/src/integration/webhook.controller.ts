import {
	Body,
	Controller,
	Delete,
	Get,
	HttpException,
	Injectable,
	Param,
	Patch,
	Post,
	Req,
	UseGuards
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { AuthedRequest } from '../auth/authed-request';
import { Public } from '../auth/public.decorator';
import { RequirePermission } from '../auth/require-permission.decorator';
import { SkipServerAccess } from '../auth/server-access.decorator';
import { hashToken } from '../common/access-token';
import { CreateWebhookDto, UpdateWebhookDto, WebhookPostDto } from '../dto';
import { WebhookService } from './webhook.service';

/**
 * Counts per address used, not per caller: one build server may feed many
 * webhooks. The token is part of it so that a wrong one can't use up the limit.
 */
@Injectable()
export class WebhookThrottlerGuard extends ThrottlerGuard {
	protected async getTracker(req: { params: { id: string; token: string } }): Promise<string> {
		return `${req.params.id}:${hashToken(req.params.token)}`;
	}
}

@ApiTags('webhooks')
@Controller()
export class WebhookController {
	constructor(private readonly webhooks: WebhookService) {}

	@Post('webhooks/:id/:token')
	@Public()
	@UseGuards(WebhookThrottlerGuard)
	@ApiOperation({ summary: 'Post a message through a webhook. The address is the credential.' })
	post(@Param('id') id: string, @Param('token') token: string, @Body() body: WebhookPostDto) {
		return this.webhooks.post(id, token, body.content);
	}

	@Get('webhooks/:id/profile')
	@SkipServerAccess()
	@ApiOperation({ summary: "A webhook's name and picture, for members of its server" })
	profile(@Param('id') id: string, @Req() req: AuthedRequest) {
		return this.webhooks.profile(id, this.did(req));
	}

	@Get('servers/:serverId/webhooks')
	@RequirePermission('MANAGE_CHANNELS')
	@ApiOperation({ summary: "A server's webhooks, without their addresses" })
	list(@Param('serverId') serverId: string, @Req() req: AuthedRequest) {
		return this.webhooks.list(serverId, this.did(req));
	}

	@Post('servers/:serverId/webhooks')
	@RequirePermission('MANAGE_CHANNELS')
	@ApiOperation({ summary: 'Create a webhook. Its address is only in this response.' })
	create(
		@Param('serverId') serverId: string,
		@Body() body: CreateWebhookDto,
		@Req() req: AuthedRequest
	) {
		return this.webhooks.create(serverId, this.did(req), body);
	}

	@Patch('servers/:serverId/webhooks/:id')
	@RequirePermission('MANAGE_CHANNELS')
	@ApiOperation({ summary: "Change a webhook's name, picture or channel" })
	update(
		@Param('serverId') serverId: string,
		@Param('id') id: string,
		@Body() body: UpdateWebhookDto,
		@Req() req: AuthedRequest
	) {
		return this.webhooks.update(serverId, id, this.did(req), body);
	}

	@Post('servers/:serverId/webhooks/:id/url')
	@RequirePermission('MANAGE_CHANNELS')
	@ApiOperation({ summary: 'Replace the address' })
	renewUrl(
		@Param('serverId') serverId: string,
		@Param('id') id: string,
		@Req() req: AuthedRequest
	) {
		return this.webhooks.renewUrl(serverId, id, this.did(req));
	}

	@Delete('servers/:serverId/webhooks/:id')
	@RequirePermission('MANAGE_CHANNELS')
	@ApiOperation({ summary: 'Delete a webhook. Its messages stay.' })
	async delete(
		@Param('serverId') serverId: string,
		@Param('id') id: string,
		@Req() req: AuthedRequest
	) {
		await this.webhooks.delete(serverId, id, this.did(req));
		return { success: true };
	}

	private did(req: AuthedRequest): string {
		if (!req.user?.did) throw new HttpException('Not authenticated', 401);
		return req.user.did;
	}
}
