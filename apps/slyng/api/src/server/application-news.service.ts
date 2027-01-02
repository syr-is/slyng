import { Injectable, Optional } from '@nestjs/common';
import {
	Permissions,
	WsOp,
	stringToRecordId,
	type ApplicationUpdate,
	type ServerApplication
} from '@slyng/types';
import { UserRepository } from '../auth/user.repository';
import { ChatGateway } from '../gateway/chat.gateway';
import { RoleService } from '../role/role.service';
import {
	ServerApplicationRepository,
	ServerRepository,
	type ServerApplicationRow,
	type ServerRow
} from './server.repository';

const iso = (at: Date | null | undefined) => (at ? new Date(at).toISOString() : null);

/** What an application looks like, and who hears that it changed. */
@Injectable()
export class ApplicationNewsService {
	constructor(
		private readonly servers: ServerRepository,
		private readonly applications: ServerApplicationRepository,
		private readonly users: UserRepository,
		private readonly roles: RoleService,
		@Optional() private readonly gateway?: ChatGateway
	) {}

	/** `viewer` only so that whoever applied isn't told who decided. */
	async view(row: ServerApplicationRow, viewer: string): Promise<ServerApplication> {
		const user = await this.users.findOne({ did: row.user_id });
		return {
			id: stringToRecordId.encode(row.id),
			server_id: stringToRecordId.encode(row.server_id),
			user_id: row.user_id,
			syr_instance_url: user?.syr_instance_url,
			answers: row.answers ?? [],
			status: row.status,
			decided_by: viewer === row.user_id ? null : (row.decided_by ?? null),
			reason: row.reason ?? null,
			created_at: iso(row.created_at) as string,
			decided_at: iso(row.decided_at)
		};
	}

	reviewers(serverId: string): Promise<string[]> {
		return this.roles.peopleWith(serverId, Permissions.REVIEW_APPLICATIONS);
	}

	/** To those who may review, wherever they are in the app, and to whoever applied. */
	async changed(row: ServerApplicationRow): Promise<void> {
		const server = await this.servers.findById(row.server_id);
		if (!server) return;
		const d = { application: await this.view(row, ''), server_name: server.name };
		for (const did of await this.reviewers(stringToRecordId.encode(row.server_id))) {
			if (did !== row.user_id) this.gateway?.emitToUser(did, { op: WsOp.APPLICATION_UPDATE, d });
		}
		await this.tellApplicant(row, server);
	}

	/** Before a server is deleted, for those who still wait for it. */
	async serverGone(server: ServerRow): Promise<void> {
		const open = await this.applications.findMany({ server_id: server.id, status: 'open' });
		for (const row of open) await this.tellApplicant({ ...row, status: 'withdrawn' }, server);
	}

	private async tellApplicant(row: ServerApplicationRow, server: ServerRow): Promise<void> {
		const d: ApplicationUpdate = {
			application: await this.view(row, row.user_id),
			server_name: server.name
		};
		this.gateway?.emitToUser(row.user_id, { op: WsOp.APPLICATION_UPDATE, d });
	}
}
