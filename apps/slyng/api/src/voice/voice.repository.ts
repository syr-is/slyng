import { Injectable } from '@nestjs/common';
import type { RecordId } from 'surrealdb';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';

/**
 * Voice presence. Ephemeral by design — hard-deleted on leave/disconnect
 * (AI.md rule 4), so there is no soft-delete bookkeeping here.
 */
export interface VoiceStateRow extends Record<string, unknown> {
	id: RecordId;
	/** Speaker DID. A person has one row, a bot one for each of its calls. */
	user_id: string;
	bot?: boolean;
	// Nulled rather than removed when the user leaves a channel but keeps a row.
	channel_id?: RecordId | null;
	server_id?: RecordId | null;
	self_mute?: boolean;
	self_deaf?: boolean;
	server_mute?: boolean;
	server_deaf?: boolean;
	has_camera?: boolean;
	has_screen?: boolean;
	joined_at?: Date;
	updated_at: Date;
}

@Injectable()
export class VoiceStateRepository extends BaseRepository<VoiceStateRow> {
	protected tableName = 'voice_state';
	constructor(db: DbService) { super(db); }
}
