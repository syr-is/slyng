import {
	CanActivate,
	ExecutionContext,
	ForbiddenException,
	Injectable,
	Logger,
	NotFoundException
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { stringToRecordId } from '@slyng/types';
import { MemberAccessService } from './member-access.service';
import { ChannelRepository } from '../channel/channel.repository';
import { MessageRepository } from '../message/message.repository';
import { IS_PUBLIC_KEY } from './public.decorator';
import { ALLOW_BOTS_KEY, SKIP_SERVER_ACCESS_KEY } from './server-access.decorator';

/**
 * Blocks banned users and non-members from reading ANY server-scoped HTTP
 * endpoint (channels, messages, members, roles, voice-states, invites list,
 * etc.). Authentication is assumed to be handled by `AuthGuard` first.
 *
 * Scope resolution:
 *  - route param `:serverId`              → direct
 *  - route param `:channelId`             → resolve via channel's server_id, or
 *    require participation when it is a direct or group message
 *  - route param `:messageId` next to it   → must be a message in that channel
 *  - anything else                        → pass through (not server-scoped)
 *
 * Skip via `@Public()` or `@SkipServerAccess()` on public / pre-membership
 * endpoints (invite preview + join, `/servers/@me`, server create, etc.).
 */
@Injectable()
export class ServerAccessGuard implements CanActivate {
	private readonly logger = new Logger(ServerAccessGuard.name);

	constructor(
		private readonly reflector: Reflector,
		private readonly access: MemberAccessService,
		private readonly channels: ChannelRepository,
		private readonly messages: MessageRepository
	) {}

	async canActivate(ctx: ExecutionContext): Promise<boolean> {
		const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
			ctx.getHandler(),
			ctx.getClass()
		]);
		if (isPublic) return true;

		const skip = this.reflector.getAllAndOverride<boolean>(SKIP_SERVER_ACCESS_KEY, [
			ctx.getHandler(),
			ctx.getClass()
		]);
		const req = ctx.switchToHttp().getRequest();
		// In a direct message the check below, that it is part of it, is enough.
		const inPlace =
			!skip && (req?.params?.channelId || (await this.access.resolveRouteServerId(req)));
		if (req?.user?.bot && !inPlace) {
			const allowed = this.reflector.getAllAndOverride<boolean>(ALLOW_BOTS_KEY, [
				ctx.getHandler(),
				ctx.getClass()
			]);
			if (!allowed) throw new ForbiddenException('Bots cannot do this');
		}
		if (skip) return true;

		const userId = req?.user?.id;
		if (!userId) return false; // AuthGuard should have rejected already

		const params = req?.params ?? {};
		let serverId: string | undefined = params.serverId;
		if (!serverId && params.channelId) {
			const channel = await this.channels.findById(params.channelId);
			if (!channel) throw new ForbiddenException('Channel not found');
			const sid = channel.server_id;
			if (sid) serverId = stringToRecordId.encode(sid);
			else if (!(await this.access.isParticipant(userId, params.channelId))) {
				throw new ForbiddenException('You are not part of this conversation');
			}
			// Permissions are resolved from the channel in the path, so the
			// message has to live there: otherwise owning any server would grant
			// moderator rights over messages everywhere.
			if (params.messageId) {
				const message = await this.messages.findById(params.messageId);
				if (!message || stringToRecordId.encode(message.channel_id) !== params.channelId) {
					throw new NotFoundException('Message not found');
				}
			}
		}
		if (!serverId) return true; // route not server-scoped

		if (await this.access.isBanned(userId, serverId)) {
			throw new ForbiddenException('You are banned from this server');
		}
		if (!(await this.access.isMember(userId, serverId))) {
			throw new ForbiddenException('You are not a member of this server');
		}
		return true;
	}
}
