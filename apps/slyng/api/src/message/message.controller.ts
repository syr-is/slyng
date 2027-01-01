import { Controller, Get, Post, Patch, Delete, Param, Body, Query, Req, HttpException } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { SigningService } from '../grants/signing.service';
import { MessageService } from './message.service';
import { toMessageSearch } from './message-search';
import { Signable } from '../auth/acting-gate';
import { RequirePermission } from '../auth/require-permission.decorator';
import {
	AddReactionDto,
	EditMessageDto,
	MessageSearchDto,
	PinMessageDto,
	RemoveReactionDto,
	SendMessageDto
} from '../dto';
import type { AuthedRequest } from '../auth/authed-request';
import { GrantError } from '../grants/grant-error';
import type { BotMessageParts } from '@slyng/types';

/** People write text and share files. The rest is for bots. */
function onlyFromBots(req: AuthedRequest, { embeds, components }: BotMessageParts): void {
	if ((embeds || components) && !req.user?.bot) {
		throw new HttpException('Only bots can send embeds and buttons', 403);
	}
}

@ApiTags('messages')
@Controller('channels/:channelId')
export class MessageController {
	constructor(
		private readonly messageService: MessageService,
		private readonly signing: SigningService
	) {}

	@Get('messages')
	@Signable('ListMessages')
	@RequirePermission('READ_MESSAGES')
	@ApiOperation({ summary: 'Get messages in a channel' })
	async list(
		@Param('channelId') channelId: string,
		@Query('before') before?: string,
		@Query('after') after?: string,
		@Query('limit') limit?: string,
		@Query('include_deleted') includeDeleted?: string,
		@Req() req?: any
	) {
		return this.messageService.findByChannel(
			channelId,
			{
				before,
				after,
				limit: limit ? parseInt(limit, 10) : undefined,
				includeDeleted: includeDeleted === 'true'
			},
			req?.user?.id
		);
	}

	@Get('messages/search')
	@RequirePermission('READ_MESSAGES')
	@ApiOperation({
		summary: 'Search a direct message or group, without what is encrypted (paginated)'
	})
	async search(
		@Param('channelId') channelId: string,
		@Req() req: AuthedRequest,
		@Query() query: MessageSearchDto
	) {
		if (!req.user?.id) throw new HttpException('Unauthorized', 401);
		return this.messageService.searchInConversation(
			channelId,
			req.user.id,
			toMessageSearch(query)
		);
	}

	@Get('messages/:messageId')
	@Signable('GetMessage')
	@RequirePermission('READ_MESSAGES')
	@ApiOperation({ summary: 'One message' })
	async findOne(
		@Param('channelId') channelId: string,
		@Param('messageId') messageId: string,
		@Req() req: AuthedRequest
	) {
		if (!req.user?.id) throw new HttpException('Unauthorized', 401);
		return this.messageService.findOne(channelId, messageId, req.user.id);
	}

	@Post('messages')
	@Signable('SendMessage')
	@RequirePermission('SEND_MESSAGES')
	@ApiOperation({ summary: 'Send a message' })
	async create(
		@Param('channelId') channelId: string,
		@Body() body: SendMessageDto,
		@Req() req: AuthedRequest
	) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		const content = body.content ?? '';
		const attachments = body.attachments ?? [];
		const { embeds, components } = body;
		const sign = this.signing.for(req);
		onlyFromBots(req, body);
		if (body.encrypted) {
			if (content || attachments.length || body.reply_to?.length || embeds || components) {
				throw new HttpException('Everything in an encrypted message has to be encrypted', 400);
			}
			const { encrypted } = body;
			return this.messageService.create(channelId, userId, '', [], [], { encrypted, sign });
		}
		if (!content.trim() && attachments.length === 0 && !embeds?.length) {
			throw new HttpException('Message must have content or attachments', 400);
		}
		// Accept either a single ID (legacy) or an array. Cap at 5.
		const replyIds = Array.isArray(body.reply_to)
			? body.reply_to
			: body.reply_to
				? [body.reply_to]
				: [];
		if (replyIds.length > 5) {
			throw new HttpException('Cannot reply to more than 5 messages', 400);
		}
		return this.messageService.create(channelId, userId, content, replyIds, attachments, {
			sign,
			...(embeds ? { embeds } : {}),
			...(components ? { components } : {})
		});
	}

	@Patch('messages/:messageId')
	@Signable('EditMessage')
	@RequirePermission('SEND_MESSAGES')
	@ApiOperation({ summary: 'Edit a message' })
	async update(
		@Param('messageId') messageId: string,
		@Body() body: EditMessageDto,
		@Req() req: AuthedRequest
	) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		onlyFromBots(req, body);
		try {
			return await this.messageService.update(messageId, userId, body, this.signing.for(req));
		} catch (err) {
			if (err instanceof HttpException) throw err;
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 400);
		}
	}

	@Delete('messages/:messageId')
	@Signable('DeleteMessage')
	@ApiOperation({ summary: 'Soft-delete a message' })
	async delete(@Param('messageId') messageId: string, @Req() req: AuthedRequest) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		try {
			await this.messageService.delete(messageId, userId, this.signing.for(req));
			return { success: true };
		} catch (err) {
			if (err instanceof HttpException) throw err;
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 400);
		}
	}

	@Post('messages/:messageId/restore')
	@RequirePermission('VIEW_TRASH')
	@ApiOperation({ summary: 'Restore a soft-deleted message' })
	async restore(@Param('messageId') messageId: string, @Req() req: AuthedRequest) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		try {
			return await this.messageService.restore(messageId, userId, this.signing.for(req));
		} catch (err) {
			if (err instanceof GrantError) throw err;
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 400);
		}
	}

	@Delete('messages/:messageId/hard')
	@RequirePermission('HARD_DELETE')
	@ApiOperation({ summary: 'Permanently delete a trashed message' })
	async hardDelete(@Param('messageId') messageId: string, @Req() req: AuthedRequest) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		try {
			await this.messageService.hardDelete(messageId, userId, this.signing.for(req));
			return { success: true };
		} catch (err) {
			if (err instanceof GrantError) throw err;
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 400);
		}
	}

	@Delete('messages/:messageId/embeds')
	@ApiOperation({ summary: 'Clear embeds on own message' })
	async clearEmbeds(@Param('messageId') messageId: string, @Req() req: AuthedRequest) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		try {
			return await this.messageService.clearEmbeds(messageId, userId);
		} catch (err) {
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 400);
		}
	}

	@Post('messages/:messageId/reactions')
	@Signable('AddReaction')
	@RequirePermission('ADD_REACTIONS')
	@ApiOperation({ summary: 'Add reaction to a message' })
	async addReaction(
		@Param('channelId') channelId: string,
		@Param('messageId') messageId: string,
		@Body() body: AddReactionDto,
		@Req() req: AuthedRequest
	) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		await this.messageService.addReaction(channelId, messageId, userId, body.kind, body.value, body.image_url);
		return { success: true };
	}

	@Delete('messages/:messageId/reactions')
	@Signable('RemoveReaction')
	@RequirePermission('ADD_REACTIONS')
	@ApiOperation({ summary: 'Remove reaction from a message' })
	async removeReaction(
		@Param('channelId') channelId: string,
		@Param('messageId') messageId: string,
		@Body() body: RemoveReactionDto,
		@Req() req: AuthedRequest
	) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		await this.messageService.removeReaction(channelId, messageId, userId, body.value);
		return { success: true };
	}

	@Get('pins')
	@Signable('ListPins')
	@RequirePermission('READ_MESSAGES')
	@ApiOperation({ summary: 'Get pinned messages' })
	async listPins(
		@Param('channelId') channelId: string,
		@Query('include_deleted') includeDeleted?: string,
		@Req() req?: any
	) {
		return this.messageService.findPinned(
			channelId,
			{ includeDeleted: includeDeleted === 'true' },
			req?.user?.id
		);
	}

	@Post('pins')
	@Signable('PinMessage')
	@RequirePermission('MANAGE_MESSAGES')
	@ApiOperation({ summary: 'Pin a message' })
	async pin(
		@Param('channelId') channelId: string,
		@Body() body: PinMessageDto,
		@Req() req: AuthedRequest
	) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		try {
			await this.messageService.pin(channelId, body.message_id, userId, this.signing.for(req));
			return { success: true };
		} catch (err) {
			if (err instanceof HttpException) throw err;
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 400);
		}
	}

	@Delete('pins/:messageId')
	@Signable('UnpinMessage')
	@RequirePermission('MANAGE_MESSAGES')
	@ApiOperation({ summary: 'Unpin a message' })
	async unpin(
		@Param('channelId') channelId: string,
		@Param('messageId') messageId: string,
		@Req() req: AuthedRequest
	) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		try {
			await this.messageService.unpin(channelId, messageId, userId, this.signing.for(req));
			return { success: true };
		} catch (err) {
			if (err instanceof GrantError) throw err;
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 400);
		}
	}
}
