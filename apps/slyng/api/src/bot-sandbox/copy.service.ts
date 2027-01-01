import {
	BadRequestException,
	ConflictException,
	Injectable,
	NotFoundException
} from '@nestjs/common';
import {
	stringToRecordId,
	type BotComparison,
	type BotPart,
	type BotProposal,
	type CopyBot
} from '@slyng/types';
import { BotProposalRepository, type BotProposalRow } from '../bot-access/bot-access.repository';
import { BotAccessService } from '../bot-access/bot-access.service';
import { BotNewsService } from '../bot-access/bot-news.service';
import { IdpProfileRepository, LocalAccountRepository } from '../idp/idp.repository';
import { BotService } from '../integration/bot.service';
import { BotRepository, type BotRow } from '../integration/integration.repository';
import { CommandService } from '../interaction/command.service';
import { WebsiteService } from '../sign-in/website.service';
import { differencesOf, fingerprintOf, forProduction, type BotSettings } from './bot-settings';

const OPEN_PROPOSALS = 20;
const OLD_PROPOSALS = 20;
const nameOf = (bot: BotRow) => bot.sandbox_name ?? 'Production';

interface Compared {
	comparison: BotComparison;
	/** As the target would get them. */
	settings: BotSettings;
	target: BotRow;
}

/** Settings from one side of a bot to another, once somebody has seen what changes. */
@Injectable()
export class CopyService {
	constructor(
		private readonly bots: BotRepository,
		private readonly accounts: LocalAccountRepository,
		private readonly profiles: IdpProfileRepository,
		private readonly botService: BotService,
		private readonly commands: CommandService,
		private readonly websites: WebsiteService,
		private readonly proposals: BotProposalRepository,
		private readonly access: BotAccessService,
		private readonly news: BotNewsService
	) {}

	async compare(actor: string, from: string, to: string): Promise<BotComparison> {
		await this.assertReads(actor, from);
		return (await this.compared(from, to)).comparison;
	}

	async copy(actor: string, to: string, { from, parts, fingerprint }: CopyBot): Promise<void> {
		await this.assertReads(actor, from);
		await this.carryOut(actor, from, to, parts, fingerprint);
	}

	/** What fits of everything, into one that was just made. */
	async fill(actor: string, from: string, to: string): Promise<void> {
		await this.assertReads(actor, from);
		const { comparison } = await this.compared(from, to);
		const parts = comparison.differences.flatMap(({ part, problem }) => (problem ? [] : [part]));
		if (parts.length) await this.carryOut(actor, from, to, parts, comparison.fingerprint);
	}

	// ── Proposals ───────────────────────────────────────────────────────────

	async propose(
		actor: string,
		to: string,
		{ from, parts, fingerprint, note }: CopyBot & { note: string }
	): Promise<BotProposal> {
		await this.assertReads(actor, from);
		const { comparison, target } = await this.compared(from, to);
		if (target.production_did) throw new BadRequestException('You can copy to a sandbox yourself');
		this.assertSame(comparison, fingerprint);
		this.assertPossible(comparison, parts);
		const open = await this.proposals.count({ production_did: to, state: 'open' });
		if (open >= OPEN_PROPOSALS) {
			throw new ConflictException('There are too many open proposals. Decide about those first');
		}
		const row = await this.proposals.create({
			production_did: to,
			sandbox_did: from,
			parts,
			fingerprint,
			note,
			state: 'open',
			proposed_by: actor,
			created_at: new Date()
		});
		await this.news.about(target, { by: actor, action: 'bot_propose', details: parts.join(', ') });
		return this.view(row);
	}

	/** Open ones first, then the last ones that were decided. */
	async list(did: string): Promise<BotProposal[]> {
		const sort = { field: 'created_at', order: 'desc' } as const;
		const [open, all] = await Promise.all([
			this.proposals.findMany({ production_did: did, state: 'open' }, { sort }),
			this.proposals.findPage(
				{ production_did: did },
				{ sort, limit: OPEN_PROPOSALS + OLD_PROPOSALS }
			)
		]);
		const old = all.items.filter(({ state }) => state !== 'open').slice(0, OLD_PROPOSALS);
		return Promise.all([...open, ...old].map((row) => this.view(row)));
	}

	async approve(actor: string, did: string, id: string, fingerprint: string): Promise<void> {
		const row = await this.open(did, id);
		const { comparison, target } = await this.compared(row.sandbox_did, did);
		this.assertSame(comparison, fingerprint);
		this.assertPossible(comparison, row.parts);
		// Taken first, so that of two people only one carries it out.
		if (!(await this.proposals.decide(row.id, 'approved', actor))) throw this.decided();
		try {
			await this.carryOut(actor, row.sandbox_did, did, row.parts, fingerprint);
		} catch (err) {
			await this.proposals.reopen(row.id);
			throw err;
		}
		await this.news.about(target, {
			by: actor,
			action: 'bot_proposal_approve',
			details: await this.byWhom(row)
		});
	}

	async refuse(actor: string, did: string, id: string): Promise<void> {
		const row = await this.open(did, id);
		if (!(await this.proposals.decide(row.id, 'refused', actor))) throw this.decided();
		await this.tell(actor, did, 'bot_proposal_refuse', await this.byWhom(row));
	}

	/** Only one's own. */
	async withdraw(actor: string, did: string, id: string): Promise<void> {
		const row = await this.open(did, id);
		if (row.proposed_by !== actor) throw new NotFoundException('Proposal not found');
		if (!(await this.proposals.decide(row.id, 'withdrawn', actor))) throw this.decided();
		await this.tell(actor, did, 'bot_proposal_withdraw');
	}

	private async tell(
		by: string,
		did: string,
		action: 'bot_proposal_refuse' | 'bot_proposal_withdraw',
		details?: string
	): Promise<void> {
		const bot = await this.bots.findOne({ did });
		if (bot) await this.news.about(bot, { by, action, details });
	}

	private async byWhom({ proposed_by, parts }: BotProposalRow): Promise<string> {
		return `Proposed by ${(await this.news.person(proposed_by)).name}: ${parts.join(', ')}`;
	}

	private decided = () => new ConflictException('Somebody else has decided about this already');

	private async open(did: string, id: string): Promise<BotProposalRow> {
		const row = id.startsWith('bot_proposal:') ? await this.proposals.findById(id) : null;
		if (!row || row.production_did !== did) throw new NotFoundException('Proposal not found');
		if (row.state !== 'open') throw this.decided();
		return row;
	}

	private async view(row: BotProposalRow): Promise<BotProposal> {
		const sandbox = await this.bots.findOne({ did: row.sandbox_did });
		const comparison =
			sandbox && row.state === 'open'
				? (await this.compared(row.sandbox_did, row.production_did)).comparison
				: null;
		return {
			id: stringToRecordId.encode(row.id),
			state: row.state,
			sandbox: sandbox && { did: sandbox.did, name: nameOf(sandbox) },
			parts: row.parts,
			note: row.note,
			proposed_by: await this.news.person(row.proposed_by),
			decided_by: row.decided_by ? await this.news.person(row.decided_by) : null,
			created_at: new Date(row.created_at).toISOString(),
			decided_at: row.decided_at ? new Date(row.decided_at).toISOString() : null,
			changed: !!comparison && comparison.fingerprint !== row.fingerprint,
			comparison
		};
	}

	// ── Copying ─────────────────────────────────────────────────────────────

	private async assertReads(actor: string, did: string): Promise<void> {
		const bot = await this.bots.findOne({ did });
		if (!bot || !(await this.access.may(actor, bot, 'read'))) {
			throw new NotFoundException('Bot not found');
		}
	}

	/** Only between the sides of one bot. */
	private async compared(from: string, to: string): Promise<Compared> {
		const [source, target] = await Promise.all([from, to].map((did) => this.bots.findOne({ did })));
		if (!source || !target) throw new NotFoundException('Bot not found');
		const family = (bot: BotRow) => bot.production_did ?? bot.did;
		if (source.did === target.did || family(source) !== family(target)) {
			throw new BadRequestException('Settings can only be copied within one bot');
		}
		const [theirs, now] = await Promise.all([source, target].map((bot) => this.settings(bot)));
		const fitting = target.production_did
			? { settings: theirs, left_out: {}, problems: {} }
			: forProduction(theirs);
		if (target.listed && !theirs.profile.description) {
			fitting.problems.profile = 'a bot on the public list needs a description';
		}
		return {
			target,
			settings: fitting.settings,
			comparison: {
				from: { did: from, name: nameOf(source) },
				to: { did: to, name: nameOf(target) },
				fingerprint: fingerprintOf([from, theirs], [to, now]),
				differences: differencesOf(now, fitting.settings, fitting)
			}
		};
	}

	private async settings(bot: BotRow): Promise<BotSettings> {
		const account = await this.accounts.findByDid(bot.did);
		const profile = account && (await this.profiles.findByAccountId(account.id));
		const commands = await this.commands.list(bot.did);
		return {
			profile: {
				display_name: profile?.display_name ?? '',
				description: profile?.bio ?? '',
				avatar_url: profile?.avatar_url ?? null
			},
			commands: commands.map(({ id: _id, server_id: _server, ...command }) => command),
			dashboard: bot.dashboard ?? null,
			permissions: bot.install_permissions ?? '0',
			website: bot.website ?? null
		};
	}

	private async carryOut(
		actor: string,
		from: string,
		to: string,
		parts: BotPart[],
		fingerprint: string
	): Promise<void> {
		const { comparison, settings, target } = await this.compared(from, to);
		this.assertSame(comparison, fingerprint);
		this.assertPossible(comparison, parts);
		const has = (part: BotPart) => parts.includes(part);
		const { profile, commands, dashboard, permissions, website } = settings;
		// All of it before the first change, or half of it would be live.
		if (has('website') && website) this.websites.check(target, website);
		if (has('dashboard')) this.botService.checkDashboard(target, dashboard);
		if (has('commands')) this.commands.check(commands);
		if (has('website')) {
			if (website) await this.websites.save(actor, to, website);
			else await this.websites.remove(actor, to);
		}
		if (has('profile') || has('dashboard') || has('permissions')) {
			await this.botService.update(actor, to, {
				...(has('profile') && profile),
				...(has('dashboard') && { dashboard }),
				...(has('permissions') && { install_permissions: permissions })
			});
		}
		if (has('commands')) await this.commands.replace(to, undefined, commands);
		await this.news.about(target, {
			by: actor,
			action: 'bot_copy',
			details: `From ${comparison.from.name}: ${parts.join(', ')}`
		});
	}

	private assertSame(comparison: BotComparison, fingerprint: string): void {
		if (comparison.fingerprint !== fingerprint) {
			throw new ConflictException('Something has changed since. Look at the differences again');
		}
	}

	private assertPossible({ differences }: BotComparison, parts: BotPart[]): void {
		for (const part of parts) {
			const problem = differences.find((one) => one.part === part)?.problem;
			if (problem) throw new BadRequestException(`${part}: ${problem}`);
		}
	}
}
