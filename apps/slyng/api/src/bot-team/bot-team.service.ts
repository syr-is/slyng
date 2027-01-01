import {
	BadRequestException,
	ConflictException,
	ForbiddenException,
	HttpException,
	Injectable,
	NotFoundException
} from '@nestjs/common';
import {
	BOT_ROLES,
	mayHandle,
	PEOPLE_PER_TEAM,
	stringToRecordId,
	TEAMS_PER_PERSON,
	type BotEvent,
	type BotInvitation,
	type BotRole,
	type BotTeamMember,
	type BotTeamView,
	type UpdateTeam
} from '@slyng/types';
import type { RecordId } from 'surrealdb';
import type { z } from 'zod';
import type { AuthedUser } from '../auth/authed-request';
import { BotAccessService } from '../bot-access/bot-access.service';
import {
	BotTeamMemberRepository,
	BotTeamRepository,
	LastOwner,
	type BotTeamMemberRow,
	type BotTeamRow
} from '../bot-access/bot-access.repository';
import { BotNewsService } from '../bot-access/bot-news.service';
import { ConfirmService } from '../bot-access/confirm.service';
import type { PaginationOptions } from '../common/pagination';
import { RateLimit } from '../common/rate-limit';
import { IdpAuditRepository, type IdpAuditRow } from '../idp/idp-audit.repository';
import { LocalAccountRepository } from '../idp/idp.repository';
import { BotRepository, type BotRow } from '../integration/integration.repository';
import { NotificationService } from '../notification/notification.service';
import { UserBlockRepository } from '../relation/relation.repository';
import type { InviteToTeamSchema, UpdateTeamMemberSchema } from '@slyng/types';
import { BotLeaversService } from './bot-leavers.service';

const isHigh = (role: BotRole) => role === 'admin' || role === 'owner';

/** The routes have checked what the actor may do. What depends on whom it is done to is here. */
@Injectable()
export class BotTeamService {
	private readonly invitations = new RateLimit(1 / 60, 20);

	constructor(
		private readonly teams: BotTeamRepository,
		private readonly people: BotTeamMemberRepository,
		private readonly bots: BotRepository,
		private readonly accounts: LocalAccountRepository,
		private readonly blocks: UserBlockRepository,
		private readonly auditRows: IdpAuditRepository,
		private readonly access: BotAccessService,
		private readonly news: BotNewsService,
		private readonly confirm: ConfirmService,
		private readonly leavers: BotLeaversService,
		private readonly notifications: NotificationService
	) {}

	async list(did: string): Promise<BotTeamView[]> {
		const rows = await this.people.findMany({ user_id: did, state: 'member' });
		const views = await Promise.all(rows.map((row) => this.view(row)));
		return views.filter((view) => view !== null).sort((a, b) => a.name.localeCompare(b.name));
	}

	async get(did: string, teamId: string): Promise<BotTeamView> {
		const row = await this.access.memberOf(stringToRecordId.decode(teamId), did);
		const view = row && (await this.view(row));
		if (!view) throw new NotFoundException('Team not found');
		return view;
	}

	async create(did: string, name: string): Promise<BotTeamView> {
		await this.assertRoomFor(did, 'You');
		const now = new Date();
		const team = await this.teams.create({
			name,
			show_members: false,
			created_by: did,
			created_at: now
		});
		const member = await this.people.create({
			team_id: team.id,
			user_id: did,
			role: 'owner',
			bots: null,
			state: 'member',
			invited_by: did,
			created_at: now
		});
		this.news.record(team.id, { by: did, action: 'bot_team_create', details: name });
		this.news.refresh([did]);
		return (await this.view(member)) as BotTeamView;
	}

	async update(did: string, teamId: string, input: UpdateTeam): Promise<BotTeamView> {
		const team = await this.team(teamId);
		await this.teams.merge(team.id, input);
		this.news.record(team.id, {
			by: did,
			action: 'bot_team_update',
			details: [
				input.name && `Name: ${input.name}`,
				input.show_members !== undefined &&
					(input.show_members ? 'Shows its members' : 'Keeps its members private')
			]
				.filter(Boolean)
				.join(', ')
		});
		this.news.refresh(await this.everyoneIn(team.id));
		return this.get(did, teamId);
	}

	async delete(did: string, teamId: string): Promise<void> {
		const team = await this.team(teamId);
		const everyone = await this.everyoneIn(team.id);
		if (!(await this.teams.remove(team.id))) {
			throw new ConflictException('Move or delete the bots of this team first');
		}
		this.news.record(team.id, { by: did, action: 'bot_team_delete', details: team.name });
		this.news.refresh(everyone);
	}

	async members(did: string, teamId: string): Promise<BotTeamMember[]> {
		const team_id = stringToRecordId.decode(teamId);
		const viewer = await this.actor(team_id, did);
		const [rows, all] = await Promise.all([
			this.people.findMany({ team_id }),
			this.bots.findMany({ team_id })
		]);
		// Which others there are is none of their business.
		const bots = all.filter((bot) => reachesAll(viewer, [bot.id]));
		const members = await Promise.all(
			rows.map(async (row) => ({
				...(await this.news.person(row.user_id)),
				role: row.role,
				bots: row.bots && didsOf(row.bots, bots),
				invited: row.state === 'invited',
				since: new Date(row.created_at).toISOString()
			}))
		);
		const rank = (member: BotTeamMember) =>
			BOT_ROLES.indexOf(member.role) - (member.invited ? BOT_ROLES.length : 0);
		return members.sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name));
	}

	async invite(
		user: AuthedUser,
		teamId: string,
		input: z.output<typeof InviteToTeamSchema>
	): Promise<void> {
		const { username, role, bots } = input;
		const team = await this.team(teamId);
		const actor = await this.actor(team.id, user.did);
		this.assertMayHandle(actor.role, role);
		const reach = role === 'owner' ? null : await this.recordsOf(team.id, bots);
		this.assertReaches(actor, reach);
		// Otherwise a stolen session could let an account of the thief in.
		if (isHigh(role)) await this.confirm.check(user, input.confirm);
		if (this.invitations.take(user.did)) {
			throw new HttpException('That was a lot of invitations. Try again later.', 429);
		}
		const target = await this.someone(user.did, username);
		if (await this.people.findOne({ team_id: team.id, user_id: target })) {
			throw new ConflictException('They are in the team or invited already');
		}
		if ((await this.people.count({ team_id: team.id })) >= PEOPLE_PER_TEAM) {
			throw new ConflictException(`A team can have up to ${PEOPLE_PER_TEAM} people`);
		}
		await this.people.create({
			team_id: team.id,
			user_id: target,
			role,
			bots: reach,
			state: 'invited',
			invited_by: user.did,
			created_at: new Date()
		});
		this.news.record(team.id, {
			by: user.did,
			action: 'bot_team_invite',
			target,
			details: role
		});
		this.news.refresh(await this.everyoneIn(team.id));
		await this.tellInvited(target, team.name);
	}

	/** Somebody on this site by username. Not a bot, and nobody who wants nothing to do with them. */
	async someone(actor: string, username: string): Promise<string> {
		const account = await this.accounts.findByUsername(username);
		const did = account?.did;
		if (
			!did ||
			(await this.bots.findOne({ did })) ||
			(await this.blocks.anyBetween(actor, [did]))
		) {
			throw new NotFoundException(`There is nobody called ${username} on this site to invite`);
		}
		return did;
	}

	async tellInvited(did: string, to: string): Promise<void> {
		this.news.refresh([did], { invited_to: to });
		void this.notifications.tell(did, {
			title: `You are invited to ${to}`,
			body: 'Accept or refuse it on the page for developers.',
			tag: 'bot-invitation',
			url: '/developers'
		});
	}

	async updateMember(
		user: AuthedUser,
		teamId: string,
		did: string,
		{ role, bots, confirm }: z.output<typeof UpdateTeamMemberSchema>
	): Promise<void> {
		const team = await this.team(teamId);
		const actor = await this.actor(team.id, user.did);
		const member = await this.someoneIn(team.id, did);
		const next = role ?? member.role;
		this.assertMayHandle(actor.role, member.role);
		this.assertMayHandle(actor.role, next);
		const reach =
			next === 'owner'
				? null
				: bots === undefined
					? member.bots
					: await this.recordsOf(team.id, bots);
		this.assertReaches(actor, member.bots);
		this.assertReaches(actor, reach);
		const grows =
			BOT_ROLES.indexOf(next) > BOT_ROLES.indexOf(member.role) || !isWithin(reach, member.bots);
		if (isHigh(next) && grows) {
			await this.confirm.check(user, confirm);
		}
		await this.change(member, {
			role: next,
			bots: reach
		});
		if (member.state === 'member') {
			await this.endInvitationsOf({ ...member, role: next, bots: reach });
			await this.clearUp(team.id);
		}
		this.news.record(team.id, {
			by: user.did,
			action: 'bot_team_role',
			target: did,
			details: [role, bots === null ? 'all bots' : bots && `${bots.length} of its bots`]
				.filter(Boolean)
				.join(', ')
		});
		this.news.refresh([...(await this.everyoneIn(team.id)), did]);
	}

	async removeMember(actorDid: string, teamId: string, did: string): Promise<void> {
		const team = await this.team(teamId);
		const actor = await this.actor(team.id, actorDid);
		const member = await this.someoneIn(team.id, did);
		this.assertMayHandle(actor.role, member.role);
		this.assertReaches(actor, member.bots);
		await this.takeOut(team, member, actorDid, 'bot_team_remove');
	}

	async leave(did: string, teamId: string): Promise<void> {
		const team = await this.team(teamId);
		await this.takeOut(team, await this.actor(team.id, did), did, 'bot_team_leave');
	}

	private async takeOut(
		team: BotTeamRow,
		member: BotTeamMemberRow,
		by: string,
		action: 'bot_team_remove' | 'bot_team_leave'
	): Promise<void> {
		await this.change(member, null);
		// Or someone about to be removed could invite an account of their own first.
		await this.people.deleteWhere({
			team_id: team.id,
			invited_by: member.user_id,
			state: 'invited'
		});
		this.news.refresh([...(await this.everyoneIn(team.id)), member.user_id]);
		if (member.state === 'member') await this.clearUp(team.id);
		this.news.record(team.id, { by, action, target: member.user_id });
		// Again, as what they left behind is gone now too.
		this.news.refresh(await this.everyoneIn(team.id));
	}

	private async change(
		member: BotTeamMemberRow,
		change: Partial<BotTeamMemberRow> | null
	): Promise<void> {
		try {
			await this.people.changeKeepingOwner(member, change);
		} catch (err) {
			if (err instanceof LastOwner) {
				throw new ConflictException(
					'A team needs an owner. Make somebody else one first, or delete the team.'
				);
			}
			if (/conflict/i.test((err as Error).message)) {
				throw new ConflictException('The team changed just now. Try again.');
			}
			throw err;
		}
	}

	/** It can't fail for the person who asked: they are out, and the clock goes over it again. */
	private async clearUp(team_id: RecordId): Promise<void> {
		for (const bot of await this.bots.findMany({ team_id })) await this.leavers.clearUp(bot);
	}

	/** Open invitations that someone couldn't make anymore. */
	private async endInvitationsOf(member: BotTeamMemberRow): Promise<void> {
		const { team_id, user_id } = member;
		const open = await this.people.findMany({ team_id, invited_by: user_id, state: 'invited' });
		const gone = open.filter(
			(one) => !mayHandle(member.role, one.role) || !reachesAll(member, one.bots)
		);
		for (const one of gone) await this.people.delete(one.id);
		this.news.refresh(gone.map((one) => one.user_id));
	}

	// ── Accounts that are deleted ───────────────────────────────────────

	/** Teams that would be left without an owner. */
	async onlyOwnerOf(did: string): Promise<{ id: string; name: string }[]> {
		const mine = await this.people.findMany({ user_id: did, role: 'owner', state: 'member' });
		const alone = await Promise.all(
			mine.map(async ({ team_id }) => {
				const owners = await this.people.count({ team_id, role: 'owner', state: 'member' });
				return owners < 2 ? this.teams.findById(team_id) : null;
			})
		);
		return alone
			.filter((team) => team !== null)
			.map((team) => ({ id: stringToRecordId.encode(team.id), name: team.name }));
	}

	async leaveAll(did: string): Promise<void> {
		for (const member of await this.people.findMany({ user_id: did })) {
			const team = await this.teams.findById(member.team_id);
			if (!team) await this.people.delete(member.id);
			else if (member.state === 'member') await this.takeOut(team, member, did, 'bot_team_leave');
			else await this.people.delete(member.id);
		}
	}

	// ── Invitations ─────────────────────────────────────────────────────

	async invited(did: string): Promise<BotInvitation[]> {
		const rows = await this.people.findMany({ user_id: did, state: 'invited' });
		const found = await Promise.all(
			rows.map(async (row): Promise<BotInvitation | null> => {
				const team = await this.teams.findById(row.team_id);
				return (
					team && {
						id: stringToRecordId.encode(row.id),
						kind: 'team',
						name: team.name,
						role: row.role,
						sandbox: null,
						from: (await this.news.person(row.invited_by)).name,
						created_at: new Date(row.created_at).toISOString()
					}
				);
			})
		);
		return found.filter((one) => one !== null);
	}

	async answer(did: string, id: string, accept: boolean): Promise<void> {
		const row = await this.people.findById(id);
		const gone = () => new NotFoundException('This invitation is gone');
		if (!row || row.user_id !== did || row.state !== 'invited') throw gone();
		if (accept) {
			await this.assertRoomFor(did, 'You');
			if (!(await this.people.accept(row.id, did))) throw gone();
			this.news.record(row.team_id, { by: did, action: 'bot_team_join', details: row.role });
		} else {
			await this.people.delete(row.id);
		}
		this.news.refresh([...(await this.everyoneIn(row.team_id)), did]);
	}

	// ── What happened ───────────────────────────────────────────────────

	async activity(
		did: string,
		teamId: string,
		page: PaginationOptions
	): Promise<{ items: BotEvent[]; total: number }> {
		const team_id = stringToRecordId.decode(teamId);
		const member = await this.actor(team_id, did);
		// Someone with only some of the bots hears only of those.
		const targets =
			member.role === 'owner' || !member.bots ? undefined : await this.familiesOf(member);
		const { items, total } = await this.auditRows.findEvents({ team_id: teamId, targets }, page);
		return { items: await Promise.all(items.map((row) => this.event(row))), total };
	}

	async event(row: IdpAuditRow): Promise<BotEvent> {
		const { details, sandbox } = row.metadata as { details?: string; sandbox?: string };
		const about =
			row.target_id && row.target_id !== row.actor_did
				? (await this.news.person(row.target_id)).name
				: null;
		return {
			id: stringToRecordId.encode(row.id),
			action: row.action,
			by: await this.news.person(row.actor_did),
			about: about && sandbox ? `${about} (${sandbox})` : about,
			details: details || null,
			at: new Date(row.created_at).toISOString()
		};
	}

	private async familiesOf({ team_id, bots }: BotTeamMemberRow): Promise<string[]> {
		const mine = didsOf(bots ?? [], await this.bots.findMany({ team_id }));
		const sandboxes = await Promise.all(
			mine.map((production_did) => this.bots.findMany({ production_did }))
		);
		return [...mine, ...sandboxes.flat().map((bot) => bot.did)];
	}

	// ── Helpers ─────────────────────────────────────────────────────────

	private async view(row: BotTeamMemberRow): Promise<BotTeamView | null> {
		const { team_id, role } = row;
		const [team, members, bots] = await Promise.all([
			this.teams.findById(team_id),
			this.people.count({ team_id, state: 'member' }),
			this.bots.count({ team_id })
		]);
		return (
			team && {
				id: stringToRecordId.encode(team.id),
				name: team.name,
				show_members: team.show_members,
				role,
				members,
				bots: role === 'owner' || !row.bots ? bots : row.bots.length
			}
		);
	}

	private async team(teamId: string): Promise<BotTeamRow> {
		const team = await this.teams.findById(teamId);
		if (!team) throw new NotFoundException('Team not found');
		return team;
	}

	private async actor(team_id: RecordId, did: string): Promise<BotTeamMemberRow> {
		const member = await this.access.memberOf(team_id, did);
		if (!member) throw new NotFoundException('Team not found');
		return member;
	}

	private async someoneIn(team_id: RecordId, user_id: string): Promise<BotTeamMemberRow> {
		const member = await this.people.findOne({ team_id, user_id });
		if (!member) throw new NotFoundException('They are not in this team');
		return member;
	}

	private assertMayHandle(mine: BotRole, other: BotRole): void {
		if (!mayHandle(mine, other)) {
			throw new ForbiddenException('Only an owner of the team can do this for admins and owners');
		}
	}

	/** Whoever manages only some of the bots can't let anyone at the others, or keep them from it. */
	private assertReaches(actor: BotTeamMemberRow, bots: RecordId[] | null): void {
		if (!reachesAll(actor, bots)) {
			throw new ForbiddenException(
				'You manage only some of the bots. You can only do this for people who have no others.'
			);
		}
	}

	private async assertRoomFor(did: string, who: string): Promise<void> {
		if ((await this.people.count({ user_id: did, state: 'member' })) >= TEAMS_PER_PERSON) {
			throw new ConflictException(`${who} can be in up to ${TEAMS_PER_PERSON} teams`);
		}
	}

	async everyoneIn(team_id: RecordId): Promise<string[]> {
		return (await this.people.findMany({ team_id, state: 'member' })).map((m) => m.user_id);
	}

	private async recordsOf(team_id: RecordId, dids: string[] | null): Promise<RecordId[] | null> {
		if (!dids) return null;
		const found = (await this.bots.findMany({ team_id })).filter((bot) => dids.includes(bot.did));
		if (found.length !== new Set(dids).size) {
			throw new BadRequestException('Choose from the bots of this team');
		}
		return found.map((bot) => bot.id);
	}
}

/** Whether all of `bots` are among `others`. Null is every bot of the team. */
const isWithin = (bots: RecordId[] | null, others: RecordId[] | null): boolean => {
	if (!others) return true;
	const among = new Set(others.map(String));
	return !!bots && bots.every((id) => among.has(String(id)));
};
const reachesAll = (member: BotTeamMemberRow, bots: RecordId[] | null): boolean =>
	member.role === 'owner' || isWithin(bots, member.bots);

const didsOf = (ids: RecordId[], bots: BotRow[]): string[] => {
	const wanted = new Set(ids.map(String));
	return bots.filter((bot) => wanted.has(String(bot.id))).map((bot) => bot.did);
};
