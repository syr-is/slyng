import { randomBytes } from 'node:crypto';
import {
	BadRequestException,
	ConflictException,
	Injectable,
	NotFoundException
} from '@nestjs/common';
import {
	type BotEnvironment,
	type BotView,
	type CreateSandbox,
	type UpdateSandbox
} from '@slyng/types';
import { AccountDeletionService } from '../account-deletion/account-deletion.service';
import { BotAccessService, isOff } from '../bot-access/bot-access.service';
import { BotDayRepository } from '../bot-access/bot-access.repository';
import { BotNewsService } from '../bot-access/bot-news.service';
import { ChatGateway } from '../gateway/chat.gateway';
import { ConnectionRepository, KeyGrantRepository } from '../grants/grants.repository';
import { BotLeaversService } from '../bot-team/bot-leavers.service';
import { LocalAccountRepository, IdpProfileRepository } from '../idp/idp.repository';
import { IdpPublicService } from '../idp/idp-public.service';
import { BotService } from '../integration/bot.service';
import {
	BotCommandRepository,
	BotRepository,
	type BotRow
} from '../integration/integration.repository';
import { DashboardVisitRepository } from '../dashboard/dashboard.repository';
import { CopyService } from './copy.service';
import { TestServerService } from './test-server.service';

/**
 * Bots to try things out with. Each is an account of its own with its own tokens, key,
 * commands and everything else, so nothing it does can reach the live one.
 */
@Injectable()
export class SandboxService {
	constructor(
		private readonly bots: BotRepository,
		private readonly botService: BotService,
		private readonly access: BotAccessService,
		private readonly news: BotNewsService,
		private readonly leavers: BotLeaversService,
		private readonly copies: CopyService,
		private readonly testServers: TestServerService,
		private readonly deletion: AccountDeletionService,
		private readonly accounts: LocalAccountRepository,
		private readonly profileRows: IdpProfileRepository,
		private readonly profiles: IdpPublicService,
		private readonly commands: BotCommandRepository,
		private readonly connections: ConnectionRepository,
		private readonly keys: KeyGrantRepository,
		private readonly visits: DashboardVisitRepository,
		private readonly days: BotDayRepository,
		private readonly gateway: ChatGateway
	) {}

	/** Empty, or with the settings of another side of the bot. */
	async create(actor: string, production_did: string, input: CreateSandbox): Promise<BotRow> {
		const production = await this.bots.findOne({ did: production_did });
		if (!production) throw new NotFoundException('Bot not found');
		const others = await this.bots.findMany({ production_did });
		if (others.length >= this.botService.sandboxLimit) {
			throw new ConflictException(
				`A bot can have up to ${this.botService.sandboxLimit} sandboxes on this site`
			);
		}
		this.assertFree(input.name, others);
		const { username, display_name } = await this.profiles.getPublicProfile(production_did);
		const did = await this.botService.newAccount(
			await this.freeUsername(username ?? 'bot', input.name),
			display_name || 'Bot'
		);
		try {
			const row = await this.bots.create({
				did,
				production_did,
				sandbox_name: input.name,
				created_by: actor,
				created_at: new Date(),
				ends_at: input.ends_at ? new Date(input.ends_at) : null
			});
			await this.nameProfile(did, input.name);
			if (input.copy_from) await this.copies.fill(actor, input.copy_from, did);
			// Two at the same moment could both have found room.
			if ((await this.bots.count({ production_did })) > this.botService.sandboxLimit) {
				throw new ConflictException(
					`A bot can have up to ${this.botService.sandboxLimit} sandboxes on this site`
				);
			}
			await this.news.about(row, { by: actor, action: 'bot_sandbox_create' });
			return row;
		} catch (err) {
			await this.deletion.deleteBot(did);
			throw err;
		}
	}

	async update(actor: string, did: string, { name, ends_at }: UpdateSandbox): Promise<BotView> {
		const bot = await this.sandbox(did);
		if (name && name !== bot.sandbox_name) {
			const others = await this.bots.findMany({ production_did: bot.production_did });
			this.assertFree(
				name,
				others.filter((one) => one.did !== did)
			);
		}
		const ends = ends_at ? new Date(ends_at) : null;
		await this.bots.merge(bot.id, {
			...(name && { sandbox_name: name }),
			...(ends_at !== undefined && { ends_at: ends, ended: false })
		});
		if (name) {
			await this.nameProfile(did, name);
			this.gateway.broadcastProfileUpdate(did);
		}
		const saved = await this.sandbox(did);
		if (isOff(saved)) await this.switchOff(saved);
		await this.news.about(saved, {
			by: actor,
			action: 'bot_sandbox_update',
			details: [
				name && `Name: ${name}`,
				ends_at !== undefined && (ends ? `Ends ${ends.toISOString().slice(0, 10)}` : 'No end date')
			]
				.filter(Boolean)
				.join(', ')
		});
		return this.botService.get(actor, did);
	}

	/** Nothing is signed in as it from now on. Its end date is checked with every token too. */
	async switchOff(bot: BotRow): Promise<void> {
		await this.bots.merge(bot.id, { ended: true });
		this.gateway.endSessions(bot.did, 'This sandbox has ended.');
		await this.gateway.leaveAllCalls(bot.did);
	}

	/** What it gathered goes. Its settings, tokens, keys and testers stay. */
	async reset(actor: string, did: string): Promise<void> {
		const bot = await this.sandbox(did);
		for (const server of await this.testServers.of(did))
			await this.testServers.clear(actor, server);
		const users = [
			...(await this.connections.findMany({ bot_did: did })),
			...(await this.keys.findLive({ bot_did: did })),
			...(await this.visits.findMany({ bot_did: did }))
		].map((row) => ('user_id' in row ? String(row.user_id) : String(row.did)));
		for (const user of new Set(users)) {
			if (user !== did) await this.leavers.endUse(user, did);
		}
		const own = (await this.commands.findMany({ bot_did: did })).filter((row) => row.server_id);
		for (const row of own) await this.commands.delete(row.id);
		await this.days.deleteWhere({ bot_did: did });
		await this.leavers.commandsChanged(did);
		await this.news.about(bot, { by: actor, action: 'bot_sandbox_reset' });
	}

	/** What a program asks about the bot it is signed in as. */
	async environment(did: string): Promise<BotEnvironment> {
		const bot = await this.bots.findOne({ did });
		return bot?.production_did
			? { kind: 'sandbox', name: bot.sandbox_name ?? null }
			: { kind: 'production', name: null };
	}

	async sandbox(did: string): Promise<BotRow> {
		const bot = await this.bots.findOne({ did });
		if (!bot?.production_did) throw new NotFoundException('This is not a sandbox');
		return bot;
	}

	private assertFree(name: string, others: BotRow[]): void {
		const same = (one: BotRow) => one.sandbox_name?.toLowerCase() === name.toLowerCase();
		if (others.some(same)) throw new ConflictException('Another sandbox has this name');
		if (name.toLowerCase() === 'production') {
			throw new BadRequestException('Production is the live bot. Pick another name');
		}
	}

	private async nameProfile(did: string, sandbox_name: string): Promise<void> {
		const account = await this.accounts.findByDid(did);
		const profile = account && (await this.profileRows.findByAccountId(account.id));
		if (profile) await this.profileRows.merge(profile.id, { sandbox_name, updated_at: new Date() });
	}

	private async freeUsername(of: string, name: string): Promise<string> {
		const slug = name
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '_')
			.replace(/^_+|_+$/g, '');
		const plain = `${of.slice(0, 17)}_${slug || 'sandbox'}`.slice(0, 30);
		if (!(await this.accounts.usernameExists(plain))) return plain;
		return `${plain.slice(0, 21)}_${randomBytes(4).toString('hex')}`;
	}
}
