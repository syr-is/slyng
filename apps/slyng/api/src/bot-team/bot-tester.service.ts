import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
	stringToRecordId,
	TESTERS_PER_SANDBOX,
	type BotInvitation,
	type SandboxTester
} from '@slyng/types';
import { BotTesterRepository } from '../bot-access/bot-access.repository';
import { BotNewsService } from '../bot-access/bot-news.service';
import { BotRepository, type BotRow } from '../integration/integration.repository';
import { BotLeaversService } from './bot-leavers.service';
import { BotTeamService } from './bot-team.service';

/** People who may use a sandbox without making it. They are asked first. */
@Injectable()
export class BotTesterService {
	constructor(
		private readonly testers: BotTesterRepository,
		private readonly bots: BotRepository,
		private readonly teams: BotTeamService,
		private readonly leavers: BotLeaversService,
		private readonly news: BotNewsService
	) {}

	async list(did: string): Promise<SandboxTester[]> {
		const { did: bot_did } = await this.sandbox(did);
		const rows = await this.testers.findMany(
			{ bot_did },
			{ sort: { field: 'created_at', order: 'asc' } }
		);
		return Promise.all(
			rows.map(async (row) => ({
				...(await this.news.person(row.user_id)),
				accepted: row.state === 'accepted'
			}))
		);
	}

	async invite(actor: string, did: string, username: string): Promise<void> {
		const bot = await this.sandbox(did);
		const user_id = await this.teams.someone(actor, username);
		if (await this.testers.findOne({ bot_did: did, user_id })) {
			throw new ConflictException('They are a tester or invited already');
		}
		if ((await this.testers.count({ bot_did: did })) >= TESTERS_PER_SANDBOX) {
			throw new ConflictException(`A sandbox can have up to ${TESTERS_PER_SANDBOX} testers`);
		}
		await this.testers.create({
			bot_did: did,
			user_id,
			state: 'invited',
			invited_by: actor,
			created_at: new Date()
		});
		await this.news.about(bot, { by: actor, action: 'bot_tester_invite', details: username });
		await this.teams.tellInvited(user_id, `test ${(await this.news.person(did)).name}`);
	}

	async remove(actor: string, did: string, user_id: string): Promise<void> {
		const bot = await this.sandbox(did);
		const row = await this.testers.findOne({ bot_did: did, user_id });
		if (!row) throw new NotFoundException('They are not a tester');
		await this.end(bot, user_id);
		await this.news.about(bot, { by: actor, action: 'bot_tester_remove' });
		this.news.refresh([user_id]);
	}

	private async end(bot: BotRow, user_id: string): Promise<void> {
		await this.testers.deleteWhere({ bot_did: bot.did, user_id });
		// Somebody who also makes the bot can go on using it.
		await this.leavers.clearUpSandbox(bot);
		await this.leavers.endCall(user_id, bot);
		await this.leavers.commandsChanged(bot.did);
	}

	async invited(did: string): Promise<BotInvitation[]> {
		const rows = await this.testers.findMany({ user_id: did, state: 'invited' });
		const found = await Promise.all(
			rows.map(async (row): Promise<BotInvitation | null> => {
				const bot = await this.bots.findOne({ did: row.bot_did });
				if (!bot) return null;
				const [its, from] = await Promise.all(
					[bot.did, row.invited_by].map((who) => this.news.person(who))
				);
				return {
					id: stringToRecordId.encode(row.id),
					kind: 'tester',
					name: its.name,
					role: null,
					sandbox: bot.sandbox_name ?? null,
					from: from.name,
					created_at: new Date(row.created_at).toISOString()
				};
			})
		);
		return found.filter((one) => one !== null);
	}

	async answer(did: string, id: string, accept: boolean): Promise<void> {
		const row = await this.testers.findById(id);
		const bot = row && (await this.bots.findOne({ did: row.bot_did }));
		const gone = () => new NotFoundException('This invitation is gone');
		if (!row || !bot || row.user_id !== did || row.state !== 'invited') throw gone();
		if (!accept) await this.testers.delete(row.id);
		else if (!(await this.testers.accept(row.id, did))) throw gone();
		await this.leavers.commandsChanged(bot.did);
		await this.news.about(bot, {
			by: did,
			...(accept && { action: 'bot_tester_join' as const })
		});
	}

	private async sandbox(did: string): Promise<BotRow> {
		const bot = await this.bots.findOne({ did });
		if (!bot?.production_did) throw new NotFoundException('Only a sandbox has testers');
		return bot;
	}
}
