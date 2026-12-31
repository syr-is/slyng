import { Controller, Get, Post, Patch, Delete, Param, Body, Query, Req, HttpException } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { ChannelService } from './channel.service';
import { DmRequestService } from '../relation/dm-request.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { MessageService } from '../message/message.service';
import { RequirePermission } from '../auth/require-permission.decorator';
import { AllowBots, SkipServerAccess } from '../auth/server-access.decorator';
import { PaginatedQuery, type DateRangeOptions } from '../common/pagination';
import { ChannelReorderDto, CreateChannelDto, CreateDmDto, DmRequestAnswerDto, UpdateChannelDto } from '../dto';
import { ChannelTypeSchema } from '@slyng/types';
import type { AuthedRequest } from '../auth/authed-request';

@ApiTags('channels')
@Controller()
export class ChannelController {
	constructor(
		private readonly channelService: ChannelService,
		private readonly messageService: MessageService,
		private readonly requests: DmRequestService,
		private readonly dashboards: DashboardService
	) {}

	@Get('servers/:serverId/channels')
	@ApiOperation({ summary: 'List channels in a server (filtered by READ_MESSAGES)' })
	async listByServer(
		@Param('serverId') serverId: string,
		@Req() req: AuthedRequest,
		@Query('dashboards') dashboards?: string
	) {
		const userId = req?.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		const channels = await this.channelService.findVisibleByServer(serverId, userId);
		// Apps before 1.4 can't read this kind, and would show no channels at all.
		return channels.filter((c) => dashboards === 'true' || c.type !== 'dashboard');
	}

	@Post('servers/:serverId/channels')
	@RequirePermission('MANAGE_CHANNELS')
	@ApiOperation({ summary: 'Create a channel in a server' })
	async create(
		@Param('serverId') serverId: string,
		@Body() body: CreateChannelDto,
		@Req() req: AuthedRequest
	) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		// `CreateChannelInputSchema.type` is only `z.string().optional()`, so an
		// arbitrary string used to reach the row unchecked and persist as the
		// channel kind. Validate against the canonical enum at the boundary.
		// `??` would treat an explicit `null` as absent and silently create a text
		// channel; only an omitted property should default.
		const parsedType = ChannelTypeSchema.safeParse(
			body.type === undefined ? 'text' : body.type
		);
		if (!parsedType.success) {
			throw new HttpException(`Invalid channel type: ${String(body.type)}`, 400);
		}
		const isDashboard = parsedType.data === 'dashboard';
		if (isDashboard) {
			const choices = await this.dashboards.choices(serverId);
			if (!choices.some((c) => c.bot_did === body.bot_did)) {
				throw new HttpException('Choose a bot in this server that has a dashboard', 400);
			}
		}
		try {
			return await this.channelService.create(
				serverId,
				userId,
				body.name,
				parsedType.data,
				body.category_id,
				isDashboard ? body.bot_did : undefined
			);
		} catch (err) {
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 403);
		}
	}

	@Patch('channels/:channelId')
	@RequirePermission('MANAGE_CHANNELS')
	@ApiOperation({ summary: 'Update a channel' })
	async update(
		@Param('channelId') channelId: string,
		@Body() body: UpdateChannelDto,
		@Req() req: AuthedRequest
	) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		try {
			return await this.channelService.update(channelId, userId, body);
		} catch (err) {
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 403);
		}
	}

	@Post('servers/:serverId/channels/reorder')
	@RequirePermission('MANAGE_CHANNELS')
	@ApiOperation({ summary: 'Bulk reorder channels by position (drag-and-drop)' })
	async reorder(
		@Param('serverId') serverId: string,
		@Body() body: ChannelReorderDto,
		@Req() req: AuthedRequest
	) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		if (!Array.isArray(body.channelIds) || !body.channelIds.length) {
			throw new HttpException('channelIds must be a non-empty array', 400);
		}
		try {
			await this.channelService.reorder(serverId, body.channelIds, userId, body.categoryId);
			return { success: true };
		} catch (err) {
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 403);
		}
	}

	@Delete('channels/:channelId')
	@RequirePermission('MANAGE_CHANNELS')
	@ApiOperation({ summary: 'Soft-delete a channel (move to trash)' })
	async remove(@Param('channelId') channelId: string, @Req() req: AuthedRequest) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		try {
			await this.channelService.delete(channelId, userId);
			return { success: true };
		} catch (err) {
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 403);
		}
	}

	@Get('servers/:serverId/trash/channels')
	@RequirePermission('VIEW_TRASH')
	@ApiOperation({ summary: 'List soft-deleted channels for a server' })
	async listTrashed(@Param('serverId') serverId: string) {
		return this.channelService.listTrashedForServer(serverId);
	}

	@Get('servers/:serverId/trash/messages')
	@RequirePermission('VIEW_TRASH')
	@ApiOperation({ summary: 'List soft-deleted messages across all channels in a server (paginated)' })
	async listTrashedMessages(
		@Param('serverId') serverId: string,
		@PaginatedQuery({ dateRange: true }) p: DateRangeOptions,
		@Query('before') before?: string,
		@Query('sender_id') senderId?: string,
		@Query('deleted_by') deletedBy?: string
	) {
		return this.messageService.findTrashedInServer(serverId, {
			...p,
			before,
			sender_id: senderId,
			deleted_by: deletedBy
		});
	}

	@Get('servers/:serverId/messages/search')
	@ApiOperation({ summary: 'Search messages across the channels a member can read (paginated)' })
	async searchMessages(
		@Param('serverId') serverId: string,
		@Req() req: AuthedRequest,
		@PaginatedQuery({ dateRange: true }) p: DateRangeOptions,
		@Query('sender_id') senderId?: string,
		@Query('channel_id') channelId?: string,
		@Query('has') has?: string,
		@Query('mentions') mentions?: string,
		@Query('pinned') pinned?: string
	) {
		const userId = req?.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		return this.messageService.searchInServer(serverId, userId, {
			...p,
			sender_id: senderId,
			channel_id: channelId,
			mentions,
			has: has
				? has
						.split(',')
						.map((h) => h.trim())
						.filter(Boolean)
				: undefined,
			pinned: pinned === 'true' || pinned === '1'
		});
	}

	@Get('mentions')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Global mention inbox: recent messages mentioning the caller across all their servers' })
	async mentionInbox(@Req() req: AuthedRequest, @PaginatedQuery() p: DateRangeOptions) {
		const userId = req?.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		return this.messageService.findAllMentionsForUser(userId, {
			limit: p.limit,
			offset: p.offset
		});
	}

	@Post('channels/:channelId/restore')
	@RequirePermission('VIEW_TRASH')
	@ApiOperation({ summary: 'Restore a soft-deleted channel' })
	async restore(@Param('channelId') channelId: string, @Req() req: AuthedRequest) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		try {
			return await this.channelService.restore(channelId, userId);
		} catch (err) {
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 403);
		}
	}

	@Delete('channels/:channelId/hard')
	@RequirePermission('HARD_DELETE')
	@ApiOperation({ summary: 'Permanently delete a trashed channel and its messages' })
	async hardDelete(@Param('channelId') channelId: string, @Req() req: AuthedRequest) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		try {
			await this.channelService.hardDelete(channelId, userId);
			return { success: true };
		} catch (err) {
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 403);
		}
	}

	@Get('users/@me/channels')
	@SkipServerAccess()
	@AllowBots()
	@ApiOperation({ summary: 'List DM channels for current user' })
	async listDMs(@Req() req: AuthedRequest) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		return this.channelService.findDMChannels(userId);
	}

	@Post('users/@me/channels')
	@SkipServerAccess()
	@AllowBots()
	@ApiOperation({ summary: 'Create or get DM channel' })
	async createDM(@Body() body: CreateDmDto, @Req() req: AuthedRequest) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		return this.channelService.createDM(userId, body.recipient_id, body.syr_instance_url);
	}

	@Get('channels/:channelId/request')
	@RequirePermission('READ_MESSAGES')
	@ApiOperation({ summary: 'What you have in common with who sent you a message request' })
	async requestContext(@Param('channelId') channelId: string, @Req() req: AuthedRequest) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		return this.requests.context(channelId, userId);
	}

	@Post('channels/:channelId/request')
	@RequirePermission('READ_MESSAGES')
	@ApiOperation({ summary: 'Accept or decline a message request' })
	async answerRequest(
		@Param('channelId') channelId: string,
		@Body() body: DmRequestAnswerDto,
		@Req() req: AuthedRequest
	) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		return this.requests.answer(channelId, userId, body.action);
	}
}
