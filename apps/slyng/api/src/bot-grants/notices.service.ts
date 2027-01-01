import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { WsOp, type GrantUpdate } from '@slyng/types';
import { describeError } from '../common/describe-error';
import { ChatGateway } from '../gateway/chat.gateway';
import { KeyGrantRepository } from '../grants/grants.repository';
import { GrantsService } from '../grants/grants.service';

const EVERY_MS = 60_000;

/** Tells bots that a permission ends in 3 days, and everyone when one has run out. */
@Injectable()
export class NoticesService {
	private readonly logger = new Logger(NoticesService.name);
	private busy = false;

	constructor(
		private readonly rows: KeyGrantRepository,
		private readonly grants: GrantsService,
		private readonly gateway: ChatGateway
	) {}

	@Interval(EVERY_MS)
	async look(): Promise<void> {
		if (this.busy) return;
		this.busy = true;
		try {
			for (const { grant_id, bot_did, statement } of await this.rows.findEnding()) {
				// It gets told when it's back.
				if (!this.gateway.isOnline(bot_did) || !(await this.rows.tell(grant_id, 'ending')))
					continue;
				const expires_at = statement.expires_at as string;
				const news: GrantUpdate = { state: 'ending', grant_id, expires_at };
				this.gateway.emitToUser(bot_did, { op: WsOp.GRANT_UPDATE, d: news });
			}
			for (const row of await this.rows.findRunOut()) {
				if (await this.rows.tell(row.grant_id, 'expired')) await this.grants.ranOut(row);
			}
		} catch (err) {
			this.logger.warn(`Notices not sent: ${describeError(err)}`);
		} finally {
			this.busy = false;
		}
	}
}
