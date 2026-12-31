import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { CommandInput } from '@slyng/types';
import { RecordId } from 'surrealdb';
import { DbService } from '../db/db.service';
import { BotCommandRepository, type BotCommandRow } from '../integration/integration.repository';

/** Named after what it is, so registering it again keeps its id. */
function commandId(bot: string, server: RecordId | null, name: string): RecordId {
	const key = createHash('sha256')
		.update(JSON.stringify([bot, server && String(server), name]))
		.digest('hex')
		.slice(0, 32);
	return new RecordId('bot_command', key);
}

@Injectable()
export class CommandStore extends BotCommandRepository {
	constructor(db: DbService) {
		super(db);
	}

	/** One bot's commands: for one server, or those for everywhere. */
	async of(bot: string, server: RecordId | null): Promise<BotCommandRow[]> {
		const [rows] = await this.db.query<[BotCommandRow[]]>(
			`SELECT * FROM bot_command WHERE bot_did = $bot
				AND ${server ? 'server_id = $server' : 'server_id = NONE'} ORDER BY name ASC`,
			{ bot, server }
		);
		return rows ?? [];
	}

	/** Everything the bots on a server brought along. */
	async onServer(server: RecordId): Promise<BotCommandRow[]> {
		const [rows] = await this.db.query<[BotCommandRow[]]>(
			`SELECT * FROM bot_command WHERE (server_id = $server OR server_id = NONE)
				AND bot_did IN (SELECT VALUE user_id FROM server_member WHERE server_id = $server)
				ORDER BY name ASC`,
			{ server }
		);
		return rows ?? [];
	}

	async replace(bot: string, server: RecordId | null, commands: CommandInput[]): Promise<void> {
		const rows = commands.map((command) => ({
			id: commandId(bot, server, command.name),
			data: {
				...command,
				bot_did: bot,
				...(server ? { server_id: server } : {}),
				created_at: new Date()
			}
		}));
		await this.db.query(
			`BEGIN TRANSACTION;
			 DELETE bot_command WHERE bot_did = $bot
				AND ${server ? 'server_id = $server' : 'server_id = NONE'} AND id NOT IN $keep;
			 FOR $row IN $rows { UPSERT $row.id CONTENT $row.data };
			 COMMIT TRANSACTION;`,
			{ bot, server, rows, keep: rows.map((r) => r.id) }
		);
	}
}
