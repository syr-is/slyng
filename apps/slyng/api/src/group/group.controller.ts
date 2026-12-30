import { Body, Controller, Delete, HttpException, Param, Patch, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthedRequest } from '../auth/authed-request';
import { SkipServerAccess } from '../auth/server-access.decorator';
import { AddGroupMemberDto, CreateGroupDto, UpdateGroupDto } from '../dto';
import { GroupService } from './group.service';

/** Groups have no server; the service checks that the caller is in the group. */
@ApiTags('groups')
@Controller('groups')
@SkipServerAccess()
export class GroupController {
	constructor(private readonly groups: GroupService) {}

	@Post()
	@ApiOperation({ summary: 'Start a group with some friends' })
	create(@Req() req: AuthedRequest, @Body() body: CreateGroupDto) {
		return this.groups.create(this.did(req), body);
	}

	@Patch(':groupId')
	@ApiOperation({ summary: 'Change the name or picture' })
	update(
		@Req() req: AuthedRequest,
		@Param('groupId') groupId: string,
		@Body() body: UpdateGroupDto
	) {
		return this.groups.update(groupId, this.did(req), body);
	}

	@Post(':groupId/members')
	@ApiOperation({ summary: 'Add a friend' })
	async add(
		@Req() req: AuthedRequest,
		@Param('groupId') groupId: string,
		@Body() body: AddGroupMemberDto
	) {
		await this.groups.add(groupId, this.did(req), body.user_id);
		return { success: true };
	}

	@Delete(':groupId/members/:userId')
	@ApiOperation({ summary: 'Leave, or remove someone from a group you own' })
	async remove(
		@Req() req: AuthedRequest,
		@Param('groupId') groupId: string,
		@Param('userId') userId: string
	) {
		await this.groups.remove(groupId, this.did(req), userId);
		return { success: true };
	}

	private did(req: AuthedRequest): string {
		if (!req.user?.did) throw new HttpException('Not authenticated', 401);
		return req.user.did;
	}
}
