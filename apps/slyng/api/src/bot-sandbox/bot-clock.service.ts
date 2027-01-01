import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { BOT_DAYS, stringToRecordId } from '@slyng/types';
import { BotDayRepository } from '../bot-access/bot-access.repository';
import { BotNewsService } from '../bot-access/bot-news.service';
import { describeError } from '../common/describe-error';
import { BotLeaversService } from '../bot-team/bot-leavers.service';
import { ChatGateway } from '../gateway/chat.gateway';
import { BotRepository, BotTokenRepository } from '../integration/integration.repository';
import { SandboxService } from './sandbox.service';

const EVERY_MS = 15_000;
/** For secrets that were made in the same moment as their maker was taken out. */
const LOOK_AGAIN_MS = 10 * 60_000;

/**
 * Cuts off what is still signed in when its time has come. Signing in anew is refused
 * from that very moment, whenever this runs.
 */
@Injectable()
export class BotClockService {
	private readonly logger = new Logger(BotClockService.name);
	private busy = false;
	private lookedAt = Date.now();
	/** The first day whose counts are still there. */
	private kept = '';

	constructor(
		private readonly bots: BotRepository,
		private readonly tokens: BotTokenRepository,
		private readonly days: BotDayRepository,
		private readonly sandboxes: SandboxService,
		private readonly leavers: BotLeaversService,
		private readonly news: BotNewsService,
		private readonly gateway: ChatGateway
	) {}

	@Interval(EVERY_MS)
	async tick(): Promise<void> {
		if (this.busy) return;
		this.busy = true;
		try {
			for (const token of await this.tokens.findEnded()) {
				await this.tokens.delete(token.id);
				await this.gateway.letBotTokenEnd(
					token.bot_did,
					stringToRecordId.encode(token.id),
					'This token was replaced.'
				);
				await this.refresh(token.bot_did);
			}
			for (const bot of await this.bots.findEnding()) {
				await this.sandboxes.switchOff(bot);
				await this.refresh(bot.did);
			}
			if (Date.now() - this.lookedAt > LOOK_AGAIN_MS) {
				this.lookedAt = Date.now();
				for (const bot of await this.bots.findSandboxes()) await this.leavers.endSecrets(bot);
			}
			const oldest = new Date(Date.now() - (BOT_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
			if (oldest !== this.kept) await this.days.forgetBefore(oldest);
			this.kept = oldest;
		} catch (err) {
			this.logger.warn(`Could not end what has run out: ${describeError(err)}`);
		} finally {
			this.busy = false;
		}
	}

	private async refresh(did: string): Promise<void> {
		const bot = await this.bots.findOne({ did });
		if (bot) await this.news.changed(bot);
	}
}
