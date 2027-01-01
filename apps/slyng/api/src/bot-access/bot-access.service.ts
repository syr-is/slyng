import { Injectable } from '@nestjs/common';
import { mayWithBot, type BotAction, type BotKind, type BotRole } from '@slyng/types';
import type { RecordId } from 'surrealdb';
import { BotRepository, type BotRow } from '../integration/integration.repository';
import {
	BotTeamMemberRepository,
	BotTesterRepository,
	type BotTeamMemberRow
} from './bot-access.repository';

export interface BotAccess {
	bot: BotRow;
	/** Itself, unless it is a sandbox. Who the bot belongs to is only written there. */
	production: BotRow;
	kind: BotKind;
	role: BotRole;
}

const isSame = (a: RecordId, b: RecordId) => String(a) === String(b);

export const SANDBOX_ONLY =
	'This bot is a sandbox for trying things out. Only those who make or test it can use it.';

/** Its end date has come. Nothing signs in as it and nobody can use it, until that is changed. */
export const isOff = (bot: BotRow): boolean => !!bot.ends_at && new Date(bot.ends_at) <= new Date();

/**
 * Who may do what with a bot. Everything that asks this asks here: the routes through
 * `BotAccessGuard`, and the few places that start from a server or a message.
 */
@Injectable()
export class BotAccessService {
	constructor(
		private readonly bots: BotRepository,
		private readonly people: BotTeamMemberRepository,
		private readonly testers: BotTesterRepository
	) {}

	/** Null if it isn't there or is none of their business, which look the same from outside. */
	async find(actor: string, did: string): Promise<BotAccess | null> {
		const bot = await this.bots.findOne({ did });
		return bot && this.with(actor, bot);
	}

	async with(actor: string, bot: BotRow): Promise<BotAccess | null> {
		const production = await this.productionOf(bot);
		const role = production && (await this.roleWith(actor, production));
		return role
			? { bot, production, kind: bot.production_did ? 'sandbox' : 'production', role }
			: null;
	}

	async may(actor: string, bot: BotRow, action: BotAction): Promise<boolean> {
		const access = await this.with(actor, bot);
		return !!access && mayWithBot(access.role, access.kind, action);
	}

	async productionOf(bot: BotRow): Promise<BotRow | null> {
		return bot.production_did ? this.bots.findOne({ did: bot.production_did }) : bot;
	}

	private async roleWith(actor: string, production: BotRow): Promise<BotRole | null> {
		if (!production.team_id) return production.owner_id === actor ? 'owner' : null;
		const member = await this.memberOf(production.team_id, actor);
		return member && reachesBot(member, production) ? member.role : null;
	}

	async memberOf(team_id: RecordId, user_id: string): Promise<BotTeamMemberRow | null> {
		return this.people.findOne({ team_id, user_id, state: 'member' });
	}

	/** Without the sandboxes. */
	async botsOf(actor: string): Promise<BotRow[]> {
		const own = await this.bots.findMany({ owner_id: actor });
		const teams = await this.people.findMany({ user_id: actor, state: 'member' });
		const shared = await Promise.all(
			teams.map(async (member) =>
				(await this.bots.findMany({ team_id: member.team_id })).filter((bot) =>
					reachesBot(member, bot)
				)
			)
		);
		return [...own, ...shared.flat()].sort(
			(a, b) => +new Date(a.created_at) - +new Date(b.created_at)
		);
	}

	/** Everyone who sees the bot on their page. */
	async audience(bot: BotRow): Promise<string[]> {
		const production = await this.productionOf(bot);
		if (!production) return [];
		if (!production.team_id) return production.owner_id ? [production.owner_id] : [];
		const members = await this.people.findMany({ team_id: production.team_id, state: 'member' });
		return members.filter((m) => reachesBot(m, production)).map((m) => m.user_id);
	}

	/**
	 * Whether someone may use a bot: its commands, its dashboard, its website, or talk to
	 * it. Anyone may, but a sandbox is for those who make it and its testers.
	 */
	async canUse(did: string, bot_did: string): Promise<boolean> {
		const bot = await this.bots.findOne({ did: bot_did });
		return !bot || this.canUseBot(did, bot);
	}

	async canUseBot(did: string, bot: BotRow): Promise<boolean> {
		if (!bot.production_did) return true;
		return !isOff(bot) && (await this.isAmong(did, bot));
	}

	/** Any sandbox in this server, which only its makers may keep one in. */
	async hasSandbox(server_id: RecordId): Promise<boolean> {
		return (await this.bots.sandboxesIn(server_id)).length > 0;
	}

	/** Makes a sandbox or tests it, whether it is on or not. */
	async isAmong(did: string, bot: BotRow): Promise<boolean> {
		if (await this.may(did, bot, 'write')) return true;
		return !!(await this.testers.findOne({ bot_did: bot.did, user_id: did, state: 'accepted' }));
	}
}

const reachesBot = (member: BotTeamMemberRow, bot: BotRow): boolean =>
	member.role === 'owner' || !member.bots || member.bots.some((id) => isSame(id, bot.id));
