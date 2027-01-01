import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { stringToRecordId } from '@slyng/types';
import { MemberAccessService } from '../auth/member-access.service';
import { UserRepository } from '../auth/user.repository';
import { fetchChecked, privateHostsAllowed, publicOnly } from '../common/public-host';
import type { ConnectionRow } from '../grants/grants.repository';
import { IdentityAliasRepository } from '../idp/identity-alias.repository';
import { IdpCryptoService } from '../idp/idp-crypto.service';
import { IdpPublicService } from '../idp/idp-public.service';
import { privateId } from '../idp/private-id';
import {
	ServerMemberRepository,
	ServerRepository,
	ServerRoleRepository
} from '../server/server.repository';
import type { SignInRequest } from './sign-in-request';

export type Scope = SignInRequest['scope'];

interface Name {
	username?: string | null;
	display_name?: string | null;
}

/** The home of someone's identity didn't say who they are. */
export class HomeAway extends Error {}

const LONGEST_PROFILE = 256 * 1024;

/** What a website is told about someone, as it is now. */
@Injectable()
export class ClaimsService {
	constructor(
		private readonly config: ConfigService,
		private readonly users: UserRepository,
		private readonly profiles: IdpPublicService,
		private readonly servers: ServerRepository,
		private readonly members: ServerMemberRepository,
		private readonly roles: ServerRoleRepository,
		private readonly access: MemberAccessService,
		private readonly aliases: IdentityAliasRepository,
		private readonly crypto: IdpCryptoService
	) {}

	subject(row: Pick<ConnectionRow, 'did' | 'bot_did'>): string {
		return privateId(this.crypto.serverSecret(), this.aliases, row.did, row.bot_did);
	}

	/** Whether what someone approved includes this, and still holds. */
	async covers(row: ConnectionRow, scope: Scope): Promise<boolean> {
		if (scope === 'openid') return true;
		if (scope === 'openid slyng.site') return row.identity === 'site';
		if (row.identity !== 'server' || !row.server_id) return false;
		return (await this.sharedServers(row.did, row.bot_did)).some(({ id }) => id === row.server_id);
	}

	/** Where the person and the bot both are. */
	async sharedServers(did: string, botDid: string): Promise<{ id: string; name: string }[]> {
		const [mine, its] = await Promise.all(
			[did, botDid].map((user_id) => this.members.findMany({ user_id }))
		);
		const there = new Set(its.map((m) => stringToRecordId.encode(m.server_id)));
		const both = mine.filter((m) => there.has(stringToRecordId.encode(m.server_id)));
		const found = await this.servers.findByIds(both.map((m) => m.server_id));
		const all = await Promise.all(
			found.map(async ({ id: recordId, name }) => {
				const id = stringToRecordId.encode(recordId);
				const [me, it] = await Promise.all([
					this.access.isAllowed(did, id),
					this.access.isAllowed(botDid, id)
				]);
				return me && it ? [{ id, name }] : [];
			})
		);
		return all.flat().sort((a, b) => a.name.localeCompare(b.name));
	}

	/** Ask `covers` first. Throws `HomeAway` if their name can't be found out now. */
	async of(row: ConnectionRow, scope: Scope): Promise<Record<string, unknown>> {
		const sub = this.subject(row);
		if (scope === 'openid') return { sub };
		if (scope === 'openid slyng.site') return { sub, slyng_did: row.did };
		const id = row.server_id as string;
		const server_id = stringToRecordId.decode(id);
		const [server, member] = await Promise.all([
			this.servers.findById(server_id),
			this.members.findOne({ server_id, user_id: row.did })
		]);
		if (!server || !member) throw new Error('covers() has to be asked first');
		const roles = (await this.roles.findByIds(member.role_ids ?? []))
			.filter((role) => !role.deleted && !role.is_default)
			.sort((a, b) => b.position - a.position);
		const profile = member.nickname ? null : await this.nameOf(row.did);
		return {
			sub,
			slyng_server: {
				id,
				name: server.name,
				display_name: member.nickname || profile?.display_name || profile?.username || '',
				roles: roles.map((role) => ({ id: stringToRecordId.encode(role.id), name: role.name }))
			}
		};
	}

	/** Names are never stored here, so somebody else's home has to be asked each time. */
	async nameOf(did: string): Promise<Name> {
		const here = await this.profiles.getPublicProfile(did).catch(() => null);
		if (here) return here;
		const user = await this.users.findOne({ did });
		const home = user?.syr_instance_url?.replace(/\/+$/, '');
		if (!home) throw new HomeAway();
		try {
			const manifest = (await this.ask(`${home}/.well-known/syr/${encodeURIComponent(did)}`)) as {
				endpoints?: { profile?: string };
			};
			const profile = (await this.ask(String(manifest.endpoints?.profile))) as {
				data?: { did?: string; username?: unknown; display_name?: unknown };
			};
			// A home only speaks for its own people.
			if (profile.data?.did !== did) throw new HomeAway();
			const text = (value: unknown) =>
				typeof value === 'string' ? value.slice(0, 200) : undefined;
			return {
				username: text(profile.data.username),
				display_name: text(profile.data.display_name)
			};
		} catch {
			throw new HomeAway();
		}
	}

	private async ask(url: string): Promise<unknown> {
		const res = await fetchChecked(
			new URL(url),
			{ headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5000) },
			publicOnly(privateHostsAllowed(this.config))
		);
		if (!res.ok || !res.body) throw new HomeAway();
		const parts: Uint8Array[] = [];
		let size = 0;
		for await (const part of res.body) {
			size += part.length;
			if (size > LONGEST_PROFILE) throw new HomeAway();
			parts.push(part);
		}
		return JSON.parse(Buffer.concat(parts).toString());
	}
}
