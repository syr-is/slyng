import { Injectable, NotFoundException } from '@nestjs/common';
import { isAbility } from '@slyng/key-trees';
import {
	stringToRecordId,
	WsOp,
	type Connection,
	type ConnectionGrant,
	type GrantIdentity,
	type NamedServer
} from '@slyng/types';
import { Subject } from 'rxjs';
import { ChatGateway } from '../gateway/chat.gateway';
import { IdpAuditService } from '../idp/idp-audit.service';
import { IdpPublicService } from '../idp/idp-public.service';
import { ServerRepository } from '../server/server.repository';
import { ConnectionRepository, KeyGrantRepository, type ConnectionRow } from './grants.repository';

export interface NewConnection {
	did: string;
	bot_did: string;
	kind: ConnectionRow['kind'];
	identity: GrantIdentity;
	/** Only with the `server` identity. */
	server_id?: string;
	/** Only for a website. */
	origin?: string;
	/** True if it is there for its grants alone, and goes with the last of them. */
	needs_grant: boolean;
	expires_at?: Date | null;
}

/** The bots and websites someone approved: who they are to them, and the list in the settings. */
@Injectable()
export class ConnectionsService {
	/** One is gone. Whoever gave tokens for it ends those. */
	readonly removed = new Subject<ConnectionRow>();

	constructor(
		private readonly connections: ConnectionRepository,
		private readonly grants: KeyGrantRepository,
		private readonly servers: ServerRepository,
		private readonly profiles: IdpPublicService,
		private readonly audit: IdpAuditService,
		private readonly gateway: ChatGateway
	) {}

	/** Once per person, bot and kind. Approving it again changes the one there is. */
	async connect(input: NewConnection): Promise<ConnectionRow> {
		const { did, bot_did, kind } = input;
		const now = new Date();
		const row = {
			...input,
			server_id: input.server_id ?? null,
			origin: input.origin ?? null,
			expires_at: input.expires_at ?? null,
			updated_at: now
		};
		const before = await this.find(did, bot_did, kind);
		const saved = before
			? await this.connections.merge(before.id, row)
			: await this.connections.create({ ...row, created_at: now });
		void this.audit.record({
			actorDid: did,
			action: 'connection_create',
			targetKind: 'identity',
			targetId: bot_did,
			metadata: { kind, identity: input.identity, origin: row.origin }
		});
		this.changed(did);
		return saved;
	}

	/** Null if it was never approved, was removed or has run out. */
	async find(
		did: string,
		bot_did: string,
		kind: ConnectionRow['kind']
	): Promise<ConnectionRow | null> {
		const row = await this.connections.findOne({ did, bot_did, kind });
		return row && !hasRunOut(row) ? row : this.forgetOld(row);
	}

	/** For someone who only kept its ID. Null if it is gone or has run out. */
	async byId(id: string): Promise<ConnectionRow | null> {
		const row = await this.connections.findById(id);
		return row && !hasRunOut(row) ? row : this.forgetOld(row);
	}

	/** Call this when it is used. */
	touch(row: ConnectionRow): Promise<void> {
		return this.connections.touch(row.id);
	}

	async list(did: string): Promise<Connection[]> {
		const [rows, grants] = await Promise.all([
			this.connections.findMany({ did }, { sort: { field: 'created_at', order: 'desc' } }),
			this.grants.findLive({ did, holder_kind: 'bot' })
		]);
		const wanted = [
			...rows.flatMap((row) => row.server_id ?? []),
			...grants.flatMap((grant) => grant.statement.servers ?? [])
		];
		const found = await this.servers.findByIds([...new Set(wanted)]);
		const names = new Map(found.map((s) => [stringToRecordId.encode(s.id), s.name]));
		const named = (id: string): NamedServer => ({ id, name: names.get(id) ?? 'A deleted server' });

		const all = await Promise.all(
			rows
				.filter((row) => !hasRunOut(row))
				.map(async (row): Promise<Connection | null> => {
					const own = row.kind === 'bot' ? grants.filter((g) => g.bot_did === row.bot_did) : [];
					if (row.needs_grant && !own.length) return null;
					const profile = await this.profiles.getPublicProfile(row.bot_did).catch(() => null);
					const list = own.map(
						({ grant_id, statement, last_used_at }): ConnectionGrant => ({
							id: grant_id,
							servers: statement.servers?.map(named) ?? null,
							abilities: statement.abilities.filter(isAbility),
							created_at: statement.issued_at,
							expires_at: statement.expires_at,
							last_used_at: last_used_at ? iso(last_used_at) : null
						})
					);
					const used = [row.last_used_at, ...own.map((g) => g.last_used_at)].flatMap((at) =>
						at ? iso(at) : []
					);
					return {
						id: stringToRecordId.encode(row.id),
						kind: row.kind,
						bot_did: row.bot_did,
						name: profile?.display_name || profile?.username || 'Bot',
						avatar_url: profile?.avatar_url ?? null,
						origin: row.origin ?? null,
						identity: row.identity,
						server: row.server_id ? named(row.server_id) : null,
						grants: list,
						created_at: iso(row.created_at),
						expires_at: row.expires_at ? iso(row.expires_at) : null,
						last_used_at: used.sort().at(-1) ?? null
					};
				})
		);
		return all.filter((one) => one !== null);
	}

	/** One of their own. Somebody else's is as if there were none. */
	async own(did: string, id: string): Promise<ConnectionRow> {
		const rows = await this.connections.findMany({ did });
		const row = rows.find((one) => stringToRecordId.encode(one.id) === id);
		if (!row) throw new NotFoundException('That was removed already');
		return row;
	}

	/** By the person. Its grants aren't ended here: `GrantsService.removeConnection` does both. */
	async remove(row: ConnectionRow): Promise<void> {
		await this.drop(row);
		void this.audit.record({
			actorDid: row.did,
			action: 'connection_remove',
			targetKind: 'identity',
			targetId: row.bot_did,
			metadata: { kind: row.kind }
		});
	}

	/** The last grant of this bot has ended. */
	async dropEmpty(did: string, bot_did: string): Promise<void> {
		for (const row of await this.connections.findMany({ did, bot_did, needs_grant: true })) {
			await this.drop(row);
		}
	}

	/** A bot, or the account of a person, is about to be deleted. */
	async dropAll(did: string): Promise<void> {
		for (const row of await this.connections.findMany({ did })) await this.drop(row);
		for (const row of await this.connections.findMany({ bot_did: did })) await this.drop(row);
	}

	private async drop(row: ConnectionRow): Promise<void> {
		if (!(await this.connections.take(row.id))) return;
		this.removed.next(row);
		this.changed(row.did);
	}

	private async forgetOld(row: ConnectionRow | null): Promise<null> {
		if (row) await this.drop(row);
		return null;
	}

	private changed(did: string): void {
		this.gateway.emitToUser(did, { op: WsOp.CONNECTIONS_UPDATE, d: {} });
	}
}

const iso = (at: Date | string) => new Date(at).toISOString();
const hasRunOut = ({ expires_at }: ConnectionRow) =>
	!!expires_at && new Date(expires_at) <= new Date();
