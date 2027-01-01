import { Injectable } from '@nestjs/common';
import { BOT_DAYS, type BotStatus } from '@slyng/types';
import { BotDayRepository } from '../bot-access/bot-access.repository';
import { BotTeamService } from '../bot-team/bot-team.service';
import { ChatGateway } from '../gateway/chat.gateway';
import { IdpAuditRepository } from '../idp/idp-audit.repository';
import { ServerMemberRepository } from '../server/server.repository';
import { VoiceService } from '../voice/voice.service';

const KEY_EVENTS = ['bot_token', 'bot_key', 'bot_website'];
const EVENTS = 10;

/** How a bot is doing. Counts only: nothing of who used it, or for what. */
@Injectable()
export class StatusService {
	constructor(
		private readonly days: BotDayRepository,
		private readonly members: ServerMemberRepository,
		private readonly audit: IdpAuditRepository,
		private readonly teams: BotTeamService,
		private readonly voice: VoiceService,
		private readonly gateway: ChatGateway
	) {}

	async of(did: string): Promise<BotStatus> {
		const { count, since } = this.gateway.connectionsOf(did);
		const [servers, counted, { items }] = await Promise.all([
			this.members.count({ user_id: did }),
			this.days.findMany({ bot_did: did }),
			this.audit.findEvents({ targets: [did], actions: KEY_EVENTS }, { limit: EVENTS })
		]);
		const days = Array.from({ length: BOT_DAYS }, (_, i) => {
			const at = new Date(Date.now() - (BOT_DAYS - 1 - i) * 86_400_000);
			const day = at.toISOString().slice(0, 10);
			const { commands = 0, errors = 0 } = counted.find((row) => row.day === day) ?? {};
			return { day, commands, errors };
		});
		return {
			connected_since: since?.toISOString() ?? null,
			connections: count,
			servers,
			calls: this.voice.getUserStates(did).length,
			days,
			events: await Promise.all(items.map((row) => this.teams.event(row)))
		};
	}
}
