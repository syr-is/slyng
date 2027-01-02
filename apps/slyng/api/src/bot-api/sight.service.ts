import { Injectable } from '@nestjs/common';
import { stringToRecordId } from '@slyng/types';
import type { RecordId } from 'surrealdb';
import { MemberAccessService } from '../auth/member-access.service';
import {
	ChannelParticipantRepository,
	ChannelRepository,
	type ChannelRow
} from '../channel/channel.repository';
import { serializeForWire } from '../common/serialize';
import { ServerMemberRepository, ServerRepository, memberView } from '../server/server.repository';
import { VoiceService } from '../voice/voice.service';
import type { Fields } from './wire';

export interface ServerSight {
	server: Fields;
	/** Channels and threads the bot can read. Threads carry a `parent_id`. */
	channels: Fields[];
}

const plain = (row: unknown) => serializeForWire(row) as Fields;
const key = (id: RecordId) => stringToRecordId.encode(id);

/** What a bot can see right now, read afresh every time. */
@Injectable()
export class SightService {
	constructor(
		private readonly access: MemberAccessService,
		private readonly servers: ServerRepository,
		private readonly members: ServerMemberRepository,
		private readonly channels: ChannelRepository,
		private readonly participants: ChannelParticipantRepository,
		private readonly voice: VoiceService
	) {}

	async serversOf(did: string): Promise<string[]> {
		const rows = await this.members.findMany({ user_id: did });
		return rows.map((m) => key(m.server_id));
	}

	/** Null when it isn't there, or no longer. */
	async server(did: string, serverId: string): Promise<ServerSight | null> {
		const server = await this.servers.findById(serverId);
		if (!server || !(await this.access.isAllowed(did, serverId))) return null;
		// Nothing a bot could do in a dashboard channel.
		const live = (await this.channels.findLiveByServer(server.id)).filter(
			(c) => c.type !== 'dashboard'
		);
		const readable = await this.access.canReadChannels(
			did,
			live.map((c) => key(c.id))
		);
		const mine = live.filter((c) => readable.has(key(c.id)));
		const threads = await this.channels.findThreadsOf(mine.map((c) => c.id));
		return { server: plain(memberView(server)), channels: [...mine, ...threads].map(plain) };
	}

	async peopleIn(serverId: string): Promise<string[]> {
		const rows = await this.members.findMany({ server_id: stringToRecordId.decode(serverId) });
		return rows.map((m) => m.user_id);
	}

	async member(serverId: string, did: string): Promise<Fields | null> {
		const server_id = stringToRecordId.decode(serverId);
		const row = await this.members.findOne({ server_id, user_id: did });
		return row && plain(row);
	}

	/** Direct messages, with who is on the other side. */
	async conversations(did: string): Promise<Fields[]> {
		const ids = await this.access.conversationsOf(did);
		const rows = (await this.channels.findByIds(ids)).filter((c) => !c.deleted);
		return Promise.all(rows.map((row) => this.conversation(did, row)));
	}

	private async conversation(did: string, row: ChannelRow): Promise<Fields> {
		const people = await this.participants.findMany({ channel_id: row.id });
		const others = people.map((p) => p.user_id).filter((p) => p !== did);
		return { ...plain(row), other_user_id: row.type === 'direct' ? others[0] : undefined, others };
	}

	callsIn(serverId: string): Fields[] {
		return Object.values(this.voice.getByServer(serverId)).flat().map(plain);
	}
}
