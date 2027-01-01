import {
	type CanActivate,
	type ExecutionContext,
	ForbiddenException,
	Injectable,
	NotFoundException
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { mayWithBot, mayWithTeam, stringToRecordId } from '@slyng/types';
import type { AuthedRequest } from '../auth/authed-request';
import { BotAccessService } from './bot-access.service';
import {
	BOT_ROUTE,
	TEAM_ROUTE,
	type BotRouteInfo,
	type TeamRouteInfo
} from './bot-route.decorator';
import { ConfirmService } from './confirm.service';

const notAllowed = () =>
	new ForbiddenException("Your role in the team doesn't allow this. Ask an admin of the team.");

/** Lets someone through to `@BotRoute` and `@TeamRoute` if their role is enough. */
@Injectable()
export class BotAccessGuard implements CanActivate {
	constructor(
		private readonly reflector: Reflector,
		private readonly access: BotAccessService,
		private readonly confirm: ConfirmService
	) {}

	async canActivate(context: ExecutionContext): Promise<boolean> {
		if (context.getType() !== 'http') return true;
		const places = [context.getHandler(), context.getClass()];
		const bot = this.reflector.getAllAndOverride<BotRouteInfo | undefined>(BOT_ROUTE, places);
		const team = this.reflector.getAllAndOverride<TeamRouteInfo | undefined>(TEAM_ROUTE, places);
		if (!bot && !team) return true;
		const request = context.switchToHttp().getRequest<AuthedRequest>();
		if (!request.user) return false;
		if (bot) await this.checkBot(request, bot);
		if (team) await this.checkTeam(request, team);
		return true;
	}

	private async checkBot(request: AuthedRequest, route: BotRouteInfo): Promise<void> {
		const { user, params, body } = request;
		const did = String(params.did ?? '');
		if (user?.bot) {
			if (!route.itself) throw new ForbiddenException('Bots cannot do this');
			if (did !== '@me' && did !== user.did) throw new NotFoundException('Bot not found');
			return;
		}
		const access = user && (await this.access.find(user.did, did));
		if (!access) throw new NotFoundException('Bot not found');
		if (!mayWithBot(access.role, access.kind, route.action)) throw notAllowed();
		if (route.confirm && access.kind === 'production')
			await this.confirm.check(user, body?.confirm);
	}

	private async checkTeam(request: AuthedRequest, route: TeamRouteInfo): Promise<void> {
		const { user, params, body } = request;
		if (!user || user.bot) throw new ForbiddenException('Bots cannot do this');
		const id = String(params.teamId ?? '');
		const member = id.startsWith('bot_team:')
			? await this.access.memberOf(stringToRecordId.decode(id), user.did)
			: null;
		if (!member) throw new NotFoundException('Team not found');
		if (!mayWithTeam(member.role, route.action)) throw notAllowed();
		if (route.confirm) await this.confirm.check(user, body?.confirm);
	}
}
