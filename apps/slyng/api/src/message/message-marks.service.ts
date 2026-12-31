import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { contentKinds } from '@slyng/types';
import type { RecordId } from 'surrealdb';
import { DmRequestService } from '../relation/dm-request.service';
import { MessageRepository, type MessageRow } from './message.repository';

/** Small, and with a pause after each, so that nobody else has to wait for long. */
const BATCH = 50;
const PAUSE_MS = 50;

/** Notes on messages that searching needs: what's in them, and whether a bot wrote them. */
@Injectable()
export class MessageMarksService implements OnApplicationBootstrap, OnModuleDestroy {
	private readonly logger = new Logger(MessageMarksService.name);
	private stopped = false;

	constructor(
		private readonly messages: MessageRepository,
		private readonly requests: DmRequestService
	) {}

	async of(
		row: Pick<
			MessageRow,
			'content' | 'encrypted' | 'attachments' | 'embeds' | 'poll' | 'sender_id' | 'from_bot'
		>
	): Promise<Required<Pick<MessageRow, 'kinds' | 'from_bot'>>> {
		return {
			kinds: row.encrypted ? [] : contentKinds(row),
			from_bot:
				row.from_bot ??
				(row.sender_id.startsWith('webhook:') || (await this.requests.isBot(row.sender_id)))
		};
	}

	onApplicationBootstrap() {
		void this.markOld().catch((err) => {
			// Searches still look into those messages themselves.
			if (!this.stopped) this.logger.warn(`Marking older messages stopped: ${err}`);
		});
	}

	onModuleDestroy() {
		this.stopped = true;
	}

	/** Goes through messages from before 1.4, once and in the background. */
	private async markOld(): Promise<void> {
		let last: RecordId | undefined;
		let total = 0;
		const bots = new Map<string, boolean>();
		while (!this.stopped) {
			const rows = await this.messages.findUnmarked(last, BATCH);
			if (!rows.length) break;
			const marks = [];
			for (const row of rows) {
				const known = row.from_bot ?? bots.get(row.sender_id);
				const { kinds, from_bot } = await this.of({ ...row, from_bot: known });
				bots.set(row.sender_id, from_bot);
				marks.push({ id: row.id, kinds, from_bot });
			}
			await this.messages.mark(marks);
			total += rows.length;
			last = rows[rows.length - 1].id;
			await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
		}
		if (total) this.logger.log(`Marked ${total} older messages for searching`);
	}
}
