import {
	Body,
	Controller,
	Delete,
	ForbiddenException,
	Get,
	HttpCode,
	NotFoundException,
	Param,
	Patch,
	Post,
	Req
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
	CreateTeamSchema,
	InviteToTeamSchema,
	UpdateTeamMemberSchema,
	UpdateTeamSchema
} from '@slyng/types';
import type { AuthedRequest, AuthedUser } from '../auth/authed-request';
import { SkipServerAccess } from '../auth/server-access.decorator';
import { TeamRoute } from '../bot-access/bot-route.decorator';
import { PaginatedQuery, type PaginationOptions } from '../common/pagination';
import { ConfirmDto, dto } from '../dto';
import { BotTeamService } from './bot-team.service';
import { BotTesterService } from './bot-tester.service';

class CreateTeamDto extends dto(CreateTeamSchema) {}
class UpdateTeamDto extends dto(UpdateTeamSchema) {}
class InviteToTeamDto extends dto(InviteToTeamSchema) {}
class UpdateTeamMemberDto extends dto(UpdateTeamMemberSchema) {}

function person(req: AuthedRequest): AuthedUser {
	if (!req.user || req.user.bot) throw new ForbiddenException('Bots cannot do this');
	return req.user;
}

@ApiTags('bot teams')
@Controller('bot-teams')
@SkipServerAccess()
export class BotTeamController {
	constructor(private readonly teams: BotTeamService) {}

	@Get()
	@ApiOperation({ summary: 'Teams of bot makers you are in' })
	list(@Req() req: AuthedRequest) {
		return this.teams.list(person(req).did);
	}

	@Post()
	@ApiOperation({ summary: 'Make a team to own bots together' })
	create(@Body() body: CreateTeamDto, @Req() req: AuthedRequest) {
		return this.teams.create(person(req).did, body.name);
	}

	@Get(':teamId')
	@TeamRoute('read')
	@ApiOperation({ summary: 'One of your teams' })
	get(@Param('teamId') teamId: string, @Req() req: AuthedRequest) {
		return this.teams.get(person(req).did, teamId);
	}

	@Patch(':teamId')
	@TeamRoute('manage')
	@ApiOperation({ summary: 'Rename a team, or choose whether its members are shown' })
	update(@Param('teamId') teamId: string, @Body() body: UpdateTeamDto, @Req() req: AuthedRequest) {
		return this.teams.update(person(req).did, teamId, body);
	}

	@Delete(':teamId')
	@TeamRoute('manage', { confirm: true })
	@ApiOperation({ summary: 'Delete a team that has no bots left' })
	@ApiBody({ type: ConfirmDto })
	async delete(@Param('teamId') teamId: string, @Req() req: AuthedRequest) {
		await this.teams.delete(person(req).did, teamId);
		return { success: true };
	}

	@Get(':teamId/members')
	@TeamRoute('read')
	@ApiOperation({ summary: 'Who is in a team, and who is invited' })
	members(@Req() req: AuthedRequest, @Param('teamId') teamId: string) {
		return this.teams.members(person(req).did, teamId);
	}

	@Post(':teamId/members')
	@TeamRoute('invite')
	@ApiOperation({ summary: 'Invite somebody on this site. They join once they accept' })
	async invite(
		@Param('teamId') teamId: string,
		@Body() body: InviteToTeamDto,
		@Req() req: AuthedRequest
	) {
		await this.teams.invite(person(req), teamId, body);
		return { success: true };
	}

	@Patch(':teamId/members/:member')
	@TeamRoute('invite')
	@ApiOperation({ summary: 'Change what somebody may do, and with which bots' })
	async updateMember(
		@Param('teamId') teamId: string,
		@Param('member') member: string,
		@Body() body: UpdateTeamMemberDto,
		@Req() req: AuthedRequest
	) {
		await this.teams.updateMember(person(req), teamId, member, body);
		return { success: true };
	}

	@Delete(':teamId/members/:member')
	@TeamRoute('invite')
	@ApiOperation({ summary: 'Remove somebody, or take an invitation back' })
	async removeMember(
		@Param('teamId') teamId: string,
		@Param('member') member: string,
		@Req() req: AuthedRequest
	) {
		await this.teams.removeMember(person(req).did, teamId, member);
		return { success: true };
	}

	@Post(':teamId/leave')
	@TeamRoute('read')
	@HttpCode(200)
	@ApiOperation({ summary: 'Leave a team' })
	async leave(@Param('teamId') teamId: string, @Req() req: AuthedRequest) {
		await this.teams.leave(person(req).did, teamId);
		return { success: true };
	}

	@Get(':teamId/activity')
	@TeamRoute('read')
	@ApiOperation({ summary: 'Who did what in a team, newest first (paginated)' })
	activity(
		@Param('teamId') teamId: string,
		@PaginatedQuery() page: PaginationOptions,
		@Req() req: AuthedRequest
	) {
		return this.teams.activity(person(req).did, teamId, page);
	}
}

/** Nobody is added to a team or made a tester without saying yes here. */
@ApiTags('bot teams')
@Controller('bot-invitations')
@SkipServerAccess()
export class BotInvitationController {
	constructor(
		private readonly teams: BotTeamService,
		private readonly testers: BotTesterService
	) {}

	@Get()
	@ApiOperation({ summary: 'Teams and sandboxes that invited you' })
	async list(@Req() req: AuthedRequest) {
		const { did } = person(req);
		return [...(await this.teams.invited(did)), ...(await this.testers.invited(did))];
	}

	@Post(':id/accept')
	@HttpCode(200)
	@ApiOperation({ summary: 'Accept an invitation' })
	accept(@Param('id') id: string, @Req() req: AuthedRequest) {
		return this.answer(req, id, true);
	}

	@Post(':id/refuse')
	@HttpCode(200)
	@ApiOperation({ summary: 'Refuse an invitation' })
	refuse(@Param('id') id: string, @Req() req: AuthedRequest) {
		return this.answer(req, id, false);
	}

	private async answer(req: AuthedRequest, id: string, accept: boolean) {
		const { did } = person(req);
		if (id.startsWith('bot_team_member:')) await this.teams.answer(did, id, accept);
		else if (id.startsWith('bot_tester:')) await this.testers.answer(did, id, accept);
		else throw new NotFoundException('This invitation is gone');
		return { success: true };
	}
}
