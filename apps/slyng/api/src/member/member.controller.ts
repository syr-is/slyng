import {
	Controller,
	Get,
	Post,
	Put,
	Delete,
	Param,
	Body,
	Query,
	Req,
	HttpException
} from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { MemberService } from './member.service';
import { GrantError } from '../grants/grant-error';
import { SigningService } from '../grants/signing.service';
import { MessageService } from '../message/message.service';
import { Signable } from '../auth/acting-gate';
import { RequirePermission } from '../auth/require-permission.decorator';
import { PaginatedQuery, type PaginationOptions } from '../common/pagination';
import { BanMemberDto, MarkChannelReadDto, PurgeMessagesDto, TimeoutMemberDto } from '../dto';
import type { AuthedRequest } from '../auth/authed-request';

@ApiTags('members')
@Controller()
export class MemberController {
	constructor(
		private readonly memberService: MemberService,
		private readonly messageService: MessageService,
		private readonly signing: SigningService
	) {}

	@Get('servers/:serverId/members')
	@ApiOperation({ summary: 'List server members (paginated)' })
	async listMembers(
		@Param('serverId') serverId: string,
		@PaginatedQuery() p: PaginationOptions,
		@Req() req?: any
	) {
		// Paginated by default. When no pagination query params are supplied,
		// return the full list to preserve backward-compat with callers that
		// expect an array (e.g. the main member-list rendering).
		const rawQuery = (req?.query ?? {}) as Record<string, unknown>;
		const paginated =
			rawQuery.limit !== undefined ||
			rawQuery.offset !== undefined ||
			rawQuery.sort !== undefined ||
			rawQuery.q !== undefined;
		if (!paginated) {
			return this.memberService.findByServer(serverId);
		}
		return this.memberService.findPageForServer(serverId, {
			...p,
			order: p.order ?? 'asc'
		});
	}

	@Delete('servers/:serverId/members/@me')
	@ApiOperation({ summary: 'Leave a server (self)' })
	async leave(@Param('serverId') serverId: string, @Req() req: AuthedRequest) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		try {
			await this.memberService.leave(serverId, userId);
			return { success: true };
		} catch (err) {
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 400);
		}
	}

	@Delete('servers/:serverId/members/:userId')
	@Signable('KickMember')
	@RequirePermission('KICK_MEMBERS')
	@ApiOperation({ summary: 'Kick a member (with optional message purge)' })
	async kick(
		@Param('serverId') serverId: string,
		@Param('userId') targetUserId: string,
		@Query('delete_seconds') deleteSeconds: string | undefined,
		@Req() req: AuthedRequest,
		@Query('reason') reason?: string
	) {
		const actor = req.user?.id;
		if (!actor) throw new HttpException('Unauthorized', 401);
		try {
			const parsed = deleteSeconds !== undefined ? parseFloat(deleteSeconds) : undefined;
			await this.memberService.kick(serverId, targetUserId, actor, {
				reason: typeof reason === 'string' ? reason.slice(0, 512) : undefined,
				deleteMessageSeconds: parsed === undefined || Number.isNaN(parsed) ? undefined : parsed,
				sign: this.signing.for(req)
			});
			return { success: true };
		} catch (err) {
			if (err instanceof GrantError) throw err;
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 400);
		}
	}

	@Post('servers/:serverId/bans')
	@Signable('BanMember')
	@RequirePermission('BAN_MEMBERS')
	@ApiOperation({ summary: 'Ban a user (with optional message purge)' })
	async ban(
		@Param('serverId') serverId: string,
		@Body() body: BanMemberDto,
		@Req() req: AuthedRequest
	) {
		const actor = req.user?.id;
		if (!actor) throw new HttpException('Unauthorized', 401);
		try {
			await this.memberService.ban(serverId, body.user_id, actor, {
				reason: body.reason,
				deleteMessageSeconds: body.delete_seconds,
				sign: this.signing.for(req)
			});
			return { success: true };
		} catch (err) {
			if (err instanceof GrantError) throw err;
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 400);
		}
	}

	@Delete('servers/:serverId/bans/:userId')
	@Signable('UnbanMember')
	@RequirePermission('BAN_MEMBERS')
	@ApiOperation({ summary: 'Unban a user' })
	async unban(
		@Param('serverId') serverId: string,
		@Param('userId') targetUserId: string,
		@Req() req: AuthedRequest
	) {
		const actor = req.user?.id;
		if (!actor) throw new HttpException('Unauthorized', 401);
		try {
			await this.memberService.unban(serverId, targetUserId, actor, this.signing.for(req));
			return { success: true };
		} catch (err) {
			if (err instanceof GrantError) throw err;
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 400);
		}
	}

	@Put('servers/:serverId/members/:userId/timeout')
	@Signable('TimeoutMember')
	@RequirePermission('TIMEOUT_MEMBERS')
	@ApiOperation({ summary: 'Time a member out, or change how long is left' })
	async timeout(
		@Param('serverId') serverId: string,
		@Param('userId') targetUserId: string,
		@Body() body: TimeoutMemberDto,
		@Req() req: AuthedRequest
	) {
		const actor = req.user?.id;
		if (!actor) throw new HttpException('Unauthorized', 401);
		try {
			return await this.memberService.timeout(serverId, targetUserId, actor, {
				...body,
				sign: this.signing.for(req)
			});
		} catch (err) {
			if (err instanceof GrantError) throw err;
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 400);
		}
	}

	@Delete('servers/:serverId/members/:userId/timeout')
	@Signable('RemoveTimeout')
	@RequirePermission('TIMEOUT_MEMBERS')
	@ApiOperation({ summary: 'End a timeout early' })
	async endTimeout(
		@Param('serverId') serverId: string,
		@Param('userId') targetUserId: string,
		@Req() req: AuthedRequest
	) {
		const actor = req.user?.id;
		if (!actor) throw new HttpException('Unauthorized', 401);
		try {
			await this.memberService.endTimeout(serverId, targetUserId, actor, this.signing.for(req));
			return { success: true };
		} catch (err) {
			if (err instanceof GrantError) throw err;
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 400);
		}
	}

	@Put('servers/:serverId/members/:userId/mute')
	@RequirePermission('MUTE_MEMBERS')
	@ApiOperation({ summary: 'Mute a member in the calls of a server' })
	mute(
		@Param('serverId') serverId: string,
		@Param('userId') targetUserId: string,
		@Req() req: AuthedRequest
	) {
		return this.setVoiceLimit(serverId, targetUserId, req, 'voice_muted', true);
	}

	@Delete('servers/:serverId/members/:userId/mute')
	@RequirePermission('MUTE_MEMBERS')
	@ApiOperation({ summary: 'Let a muted member speak again' })
	unmute(
		@Param('serverId') serverId: string,
		@Param('userId') targetUserId: string,
		@Req() req: AuthedRequest
	) {
		return this.setVoiceLimit(serverId, targetUserId, req, 'voice_muted', false);
	}

	@Put('servers/:serverId/members/:userId/deafen')
	@RequirePermission('DEAFEN_MEMBERS')
	@ApiOperation({ summary: 'Cut a member off from the sound and video of others' })
	deafen(
		@Param('serverId') serverId: string,
		@Param('userId') targetUserId: string,
		@Req() req: AuthedRequest
	) {
		return this.setVoiceLimit(serverId, targetUserId, req, 'voice_deafened', true);
	}

	@Delete('servers/:serverId/members/:userId/deafen')
	@RequirePermission('DEAFEN_MEMBERS')
	@ApiOperation({ summary: 'Let a deafened member hear and see again' })
	undeafen(
		@Param('serverId') serverId: string,
		@Param('userId') targetUserId: string,
		@Req() req: AuthedRequest
	) {
		return this.setVoiceLimit(serverId, targetUserId, req, 'voice_deafened', false);
	}

	private async setVoiceLimit(
		serverId: string,
		targetUserId: string,
		req: AuthedRequest,
		limit: 'voice_muted' | 'voice_deafened',
		on: boolean
	) {
		const actor = req.user?.id;
		if (!actor) throw new HttpException('Unauthorized', 401);
		try {
			await this.memberService.setVoiceLimit(
				serverId,
				targetUserId,
				actor,
				limit,
				on,
				this.signing.for(req)
			);
			return { success: true };
		} catch (err) {
			if (err instanceof GrantError) throw err;
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 400);
		}
	}

	@Get('servers/:serverId/bans')
	@RequirePermission('BAN_MEMBERS')
	@ApiOperation({ summary: 'List server bans (paginated)' })
	async listBans(
		@Param('serverId') serverId: string,
		@PaginatedQuery() p: PaginationOptions,
		@Req() req: AuthedRequest
	) {
		const actor = req.user?.id;
		if (!actor) throw new HttpException('Unauthorized', 401);
		try {
			return await this.memberService.listBans(serverId, actor, {
				...p,
				order: p.order ?? 'desc'
			});
		} catch (err) {
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 403);
		}
	}

	@Post('channels/:channelId/read')
	@ApiOperation({ summary: 'Mark channel as read' })
	async markRead(
		@Param('channelId') channelId: string,
		@Body() body: MarkChannelReadDto,
		@Req() req: AuthedRequest
	) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		await this.memberService.markChannelRead(userId, channelId, body.last_message_id);
		return { success: true };
	}

	// ── Moderation view endpoints ──

	@Get('servers/:serverId/members/:userId/messages')
	@RequirePermission('MANAGE_MESSAGES')
	@ApiOperation({ summary: "Paginated list of a user's messages across the server" })
	async memberMessages(
		@Param('serverId') serverId: string,
		@Param('userId') targetUserId: string,
		@PaginatedQuery() p: PaginationOptions,
		@Query('before') before?: string,
		@Req() req?: any
	) {
		return this.messageService.findBySender(
			serverId,
			targetUserId,
			{ ...p, before },
			req?.user?.id
		);
	}

	@Get('servers/:serverId/members/:userId/message-stats')
	@RequirePermission('MANAGE_MESSAGES')
	@ApiOperation({ summary: "Totals / first / last for a user's messages in a server" })
	async memberMessageStats(
		@Param('serverId') serverId: string,
		@Param('userId') targetUserId: string
	) {
		return this.messageService.statsForSender(serverId, targetUserId);
	}

	@Post('servers/:serverId/members/:userId/purge')
	@RequirePermission('MANAGE_MESSAGES')
	@ApiOperation({ summary: "Bulk delete a user's messages in the server (no kick/ban)" })
	async purgeMember(
		@Param('serverId') serverId: string,
		@Param('userId') targetUserId: string,
		@Body() body: PurgeMessagesDto,
		@Req() req: AuthedRequest
	) {
		const actorId = req.user?.id;
		if (!actorId) throw new HttpException('Unauthorized', 401);
		await this.memberService.purgeMessagesPublic(
			serverId,
			targetUserId,
			body.delete_seconds,
			actorId,
			this.signing.for(req)
		);
		return { success: true };
	}

	@Get('servers/:serverId/members/:userId/ban-history')
	@RequirePermission('BAN_MEMBERS')
	@ApiOperation({ summary: 'All ban records (active + inactive) for a user in a server' })
	async memberBanHistory(
		@Param('serverId') serverId: string,
		@Param('userId') targetUserId: string
	) {
		return this.memberService.findBanHistoryForUser(serverId, targetUserId);
	}
}
