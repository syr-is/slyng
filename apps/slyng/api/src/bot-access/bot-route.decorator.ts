import { SetMetadata } from '@nestjs/common';
import type { BotAction, TeamAction } from '@slyng/types';

export const BOT_ROUTE = 'botRoute';
export const TEAM_ROUTE = 'teamRoute';

export interface BotRouteOptions {
	/** For Production they also have to show that it is them, with `confirm` in the body. */
	confirm?: boolean;
	/** The bot may do this for itself too, with its token. */
	itself?: boolean;
}
export type BotRouteInfo = BotRouteOptions & { action: BotAction };
export type TeamRouteInfo = Pick<BotRouteOptions, 'confirm'> & { action: TeamAction };

/** What someone needs to be allowed to do with the bot in `:did`. See `BOT_RULES`. */
export const BotRoute = (action: BotAction, options: BotRouteOptions = {}) =>
	SetMetadata(BOT_ROUTE, { action, ...options } satisfies BotRouteInfo);

/** The same for the team in `:teamId`. See `TEAM_RULES`. */
export const TeamRoute = (action: TeamAction, options: Pick<BotRouteOptions, 'confirm'> = {}) =>
	SetMetadata(TEAM_ROUTE, { action, ...options } satisfies TeamRouteInfo);
