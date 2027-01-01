import { Injectable } from '@nestjs/common';
import { stringToRecordId, WsOp, type BotPerson, type MadeBy } from '@slyng/types';
import type { RecordId } from 'surrealdb';
import { UserRepository } from '../auth/user.repository';
import { ChatGateway } from '../gateway/chat.gateway';
import { IdpAuditService, type IdpAuditAction } from '../idp/idp-audit.service';
import { IdpPublicService } from '../idp/idp-public.service';
import type { BotRow } from '../integration/integration.repository';
import { BotTeamRepository, type BotTeamRow } from './bot-access.repository';
import { BotAccessService } from './bot-access.service';

interface BotNews {
	by: string;
	action?: IdpAuditAction;
	/** For people to read. Never a secret or what somebody wrote. */
	details?: string;
	metadata?: Record<string, unknown>;
	/** More than that something changed, for the pages that are open. */
	event?: Record<string, unknown>;
}

/** Tells everyone who manages a bot what changed, and writes down who did it. */
@Injectable()
export class BotNewsService {
	constructor(
		private readonly access: BotAccessService,
		private readonly teams: BotTeamRepository,
		private readonly users: UserRepository,
		private readonly profiles: IdpPublicService,
		private readonly audit: IdpAuditService,
		private readonly gateway: ChatGateway
	) {}

	/** For something that is about to be deleted, ask for the `audience` before. */
	async about(bot: BotRow, news: BotNews, audience?: string[]): Promise<void> {
		const [production, people] = await Promise.all([
			this.access.productionOf(bot),
			audience ?? this.access.audience(bot)
		]);
		this.refresh([...people, news.by], news.event);
		if (news.action)
			this.record(production?.team_id, { ...news, target: bot.did, name: bot.sandbox_name });
	}

	/** Something did by itself, so there is nobody to name. */
	async changed(bot: BotRow): Promise<void> {
		this.refresh(await this.access.audience(bot));
	}

	/** Pages of these people fetch again what they show. */
	refresh(people: string[], event: Record<string, unknown> = {}): void {
		for (const did of new Set(people)) {
			this.gateway.emitToUser(did, { op: WsOp.INTEGRATIONS_UPDATE, d: event });
		}
	}

	record(
		team: RecordId | null | undefined,
		{
			by,
			action,
			details,
			metadata,
			target,
			name
		}: Omit<BotNews, 'event'> & {
			target?: string;
			name?: string;
		}
	): void {
		if (!action) return;
		void this.audit.record({
			actorDid: by,
			action,
			targetKind: 'identity',
			targetId: target ?? null,
			metadata: { ...metadata, ...(details && { details }), ...(name && { sandbox: name }) },
			...(team && { teamId: stringToRecordId.encode(team) })
		});
	}

	/** A team, or one person. */
	async ownerOf(bot: BotRow): Promise<{ team: BotTeamRow | null; person: string | null }> {
		const production = await this.access.productionOf(bot);
		const team = production?.team_id ? await this.teams.findById(production.team_id) : null;
		return { team, person: (!team && production?.owner_id) || null };
	}

	/** Who stands behind a bot, for people who decide about it. */
	async makerOf(bot: BotRow): Promise<{ name: string; team: boolean } | null> {
		const { team, person } = await this.ownerOf(bot);
		if (team) return { name: team.name, team: true };
		return person ? { name: (await this.person(person)).name, team: false } : null;
	}

	/** Who has seen a secret, and whether they still should have. */
	async madeBy(did: string | undefined, bot: BotRow): Promise<MadeBy> {
		if (!did) return { made_by: null };
		return {
			made_by: await this.person(did),
			...(!(await this.access.may(did, bot, 'secrets')) && { replace_now: true })
		};
	}

	async person(did: string): Promise<BotPerson> {
		const profile = await this.profiles.getPublicProfile(did).catch(() => null);
		let name = profile?.display_name || profile?.username;
		if (!name) {
			const home = (await this.users.findOne({ did }))?.syr_instance_url;
			name =
				home && URL.canParse(home) ? `Someone from ${new URL(home).host}` : 'A deleted account';
		}
		return {
			did,
			name,
			username: profile?.username ?? '',
			avatar_url: profile?.avatar_url ?? null
		};
	}
}
