import { Injectable } from '@nestjs/common';
import { stringToRecordId, WsOp } from '@slyng/types';
import { BotAccessService } from '../bot-access/bot-access.service';
import { BotProposalRepository, BotTesterRepository } from '../bot-access/bot-access.repository';
import { DashboardVisitRepository } from '../dashboard/dashboard.repository';
import { ChatGateway } from '../gateway/chat.gateway';
import { ConnectionRepository, KeyGrantRepository } from '../grants/grants.repository';
import { GrantsService } from '../grants/grants.service';
import {
	BotRepository,
	BotTokenRepository,
	type BotRow
} from '../integration/integration.repository';
import { MemberService } from '../member/member.service';
import { ServerMemberRepository, ServerRepository } from '../server/server.repository';

/**
 * What someone leaves behind when they can't manage a bot anymore. Their secrets of
 * sandboxes end at once. Those of Production go on, as ending them would stop a live
 * bot, and its admins see that they should be replaced.
 */
@Injectable()
export class BotLeaversService {
	constructor(
		private readonly access: BotAccessService,
		private readonly bots: BotRepository,
		private readonly tokens: BotTokenRepository,
		private readonly keys: KeyGrantRepository,
		private readonly connections: ConnectionRepository,
		private readonly visits: DashboardVisitRepository,
		private readonly testers: BotTesterRepository,
		private readonly proposals: BotProposalRepository,
		private readonly servers: ServerRepository,
		private readonly memberships: ServerMemberRepository,
		private readonly members: MemberService,
		private readonly grants: GrantsService,
		private readonly gateway: ChatGateway
	) {}

	/** After who belongs to a bot has changed in any way. */
	async clearUp(production: BotRow): Promise<void> {
		for (const proposal of await this.proposals.findMany({
			production_did: production.did,
			state: 'open'
		})) {
			if (!(await this.access.may(proposal.proposed_by, production, 'propose'))) {
				await this.proposals.decide(proposal.id, 'withdrawn', proposal.proposed_by);
			}
		}
		for (const sandbox of await this.bots.findMany({ production_did: production.did })) {
			await this.clearUpSandbox(sandbox);
			await this.commandsChanged(sandbox.did);
		}
	}

	async clearUpSandbox(sandbox: BotRow): Promise<void> {
		const { did } = sandbox;
		const isOut = async (maker: string | undefined) =>
			!!maker && !(await this.access.may(maker, sandbox, 'secrets'));

		for (const token of await this.tokens.findMany({ bot_did: did })) {
			if (!(await isOut(token.made_by))) continue;
			await this.tokens.delete(token.id);
			await this.gateway.endBotToken(
				did,
				stringToRecordId.encode(token.id),
				'Whoever made this token no longer manages the bot.'
			);
		}
		const key = await this.grants.ownKeyOf(did);
		if (key && (await isOut(key.made_by))) {
			await this.grants.endOne(did, key.grant_id, { reason: 'removed' });
		}
		const kept = [];
		for (const secret of sandbox.website_secrets ?? []) {
			if (!(await isOut(secret.made_by))) kept.push(secret);
		}
		if (kept.length !== (sandbox.website_secrets ?? []).length) {
			await this.bots.merge(sandbox.id, { website_secrets: kept });
		}
		for (const tester of await this.testers.findMany({ bot_did: did, state: 'invited' })) {
			if (await isOut(tester.invited_by)) await this.testers.delete(tester.id);
		}
		await this.checkTestServers(sandbox);
		for (const { server_id } of await this.memberships.findMany({ user_id: did })) {
			await this.checkServer(sandbox, stringToRecordId.encode(server_id));
		}
		const users = [
			...(await this.connections.findMany({ bot_did: did })),
			...(await this.keys.findLive({ bot_did: did }))
		].map((row) => row.did);
		for (const user of new Set(users)) {
			if (user !== did && !(await this.access.isAmong(user, sandbox))) {
				await this.endUse(user, did);
			}
		}
	}

	/** A sandbox stays only on servers of the people who make it. */
	async checkServer(sandbox: BotRow, serverId: string): Promise<void> {
		const server = await this.servers.findById(serverId);
		if (!server || (await this.access.may(server.owner_id, sandbox, 'write'))) return;
		await this.members.leave(serverId, sandbox.did);
	}

	/** Whoever isn't among its makers and testers anymore can't stay in its test servers. */
	private async checkTestServers(sandbox: BotRow): Promise<void> {
		for (const server of await this.servers.findMany({ sandbox_did: sandbox.did })) {
			const id = stringToRecordId.encode(server.id);
			if (!(await this.access.may(server.owner_id, sandbox, 'write'))) {
				// Theirs to keep, as a server like any other. The bot leaves it below.
				await this.servers.merge(server.id, { sandbox_did: null });
				continue;
			}
			for (const { user_id } of await this.memberships.findMany({ server_id: server.id })) {
				if (user_id === sandbox.did || (await this.access.isAmong(user_id, sandbox))) continue;
				await this.members.leave(id, user_id);
			}
		}
	}

	/** People who may use a sandbox see its commands, and others don't. */
	async commandsChanged(did: string): Promise<void> {
		for (const row of await this.memberships.findMany({ user_id: did })) {
			const server_id = stringToRecordId.encode(row.server_id);
			this.gateway.emitToServer(server_id, { op: WsOp.COMMANDS_UPDATE, d: { server_id } });
		}
	}

	/** What someone allowed a sandbox, and its website, when they may not use it anymore. */
	async endUse(did: string, sandbox: string): Promise<void> {
		for (const row of await this.connections.findMany({ did, bot_did: sandbox })) {
			await this.grants.removeConnection(did, stringToRecordId.encode(row.id)).catch((err) => {
				// It went with its last grant.
				if ((err as { status?: number }).status !== 404) throw err;
			});
		}
		await this.grants.endForBot(sandbox, { did });
		await this.visits.deleteWhere({ user_id: did, bot_did: sandbox });
		this.gateway.emitToUser(did, { op: WsOp.DASHBOARD_UPDATE, d: { bot_did: sandbox } });
	}
}
