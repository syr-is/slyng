import {
	Body,
	Controller,
	Delete,
	ForbiddenException,
	Get,
	HttpCode,
	Param,
	Patch,
	Post,
	Req
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AddTesterSchema, CreateSandboxSchema, UpdateSandboxSchema } from '@slyng/types';
import type { AuthedRequest } from '../auth/authed-request';
import { AllowBots, SkipServerAccess } from '../auth/server-access.decorator';
import { BotRoute } from '../bot-access/bot-route.decorator';
import { BotTesterService } from '../bot-team/bot-tester.service';
import { dto } from '../dto';
import { BotService } from '../integration/bot.service';
import { SandboxService } from './sandbox.service';
import { StatusService } from './status.service';
import { TestServerService } from './test-server.service';

class CreateSandboxDto extends dto(CreateSandboxSchema) {}
class UpdateSandboxDto extends dto(UpdateSandboxSchema) {}
class AddTesterDto extends dto(AddTesterSchema) {}

export function personOf({ user }: AuthedRequest): string {
	if (!user || user.bot) throw new ForbiddenException('Bots cannot do this');
	return user.did;
}

@ApiTags('bot sandboxes')
@Controller('bots')
@SkipServerAccess()
export class SandboxController {
	constructor(
		private readonly bots: BotService,
		private readonly sandboxes: SandboxService,
		private readonly testers: BotTesterService,
		private readonly servers: TestServerService,
		private readonly statuses: StatusService
	) {}

	@Get('@me/environment')
	@AllowBots()
	@ApiOperation({ summary: 'Whether this token belongs to the live bot or to a sandbox' })
	environment(@Req() req: AuthedRequest) {
		if (!req.user?.bot) throw new ForbiddenException('Only a bot can ask this, with its token');
		return this.sandboxes.environment(req.user.did);
	}

	@Get(':did/status')
	@BotRoute('read')
	@ApiOperation({ summary: 'Whether a bot runs, and how much it is used. Only counts' })
	status(@Param('did') did: string) {
		return this.statuses.of(did);
	}

	@Post(':did/sandboxes')
	@BotRoute('add_sandbox')
	@ApiOperation({ summary: 'Make a sandbox of a bot' })
	async create(
		@Param('did') did: string,
		@Body() body: CreateSandboxDto,
		@Req() req: AuthedRequest
	) {
		const actor = personOf(req);
		const { did: made } = await this.sandboxes.create(actor, did, body);
		return this.bots.get(actor, made);
	}

	@Patch(':did/sandbox')
	@BotRoute('write')
	@ApiOperation({ summary: 'Rename a sandbox, or set when it ends' })
	update(@Param('did') did: string, @Body() body: UpdateSandboxDto, @Req() req: AuthedRequest) {
		return this.sandboxes.update(personOf(req), did, body);
	}

	@Post(':did/reset')
	@BotRoute('write')
	@HttpCode(200)
	@ApiOperation({ summary: 'Clear what a sandbox gathered. Settings, tokens and keys stay' })
	async reset(@Param('did') did: string, @Req() req: AuthedRequest) {
		await this.sandboxes.reset(personOf(req), did);
		return { success: true };
	}

	@Get(':did/testers')
	@BotRoute('read')
	@ApiOperation({ summary: 'Who may use a sandbox besides its makers' })
	listTesters(@Param('did') did: string) {
		return this.testers.list(did);
	}

	@Post(':did/testers')
	@BotRoute('write')
	@ApiOperation({ summary: 'Ask somebody on this site to test. They can refuse' })
	async addTester(
		@Param('did') did: string,
		@Body() { username }: AddTesterDto,
		@Req() req: AuthedRequest
	) {
		await this.testers.invite(personOf(req), did, username);
		return { success: true };
	}

	@Delete(':did/testers/:person')
	@BotRoute('write')
	@ApiOperation({ summary: 'Remove a tester, with everything they allowed the sandbox' })
	async removeTester(
		@Param('did') did: string,
		@Param('person') person: string,
		@Req() req: AuthedRequest
	) {
		await this.testers.remove(personOf(req), did, person);
		return { success: true };
	}

	@Get(':did/test-servers')
	@BotRoute('read')
	@ApiOperation({ summary: 'The servers made to try a sandbox out' })
	listServers(@Param('did') did: string, @Req() req: AuthedRequest) {
		return this.servers.list(personOf(req), did);
	}

	@Post(':did/test-servers')
	@BotRoute('write')
	@ApiOperation({ summary: 'Make a private server with the sandbox in it' })
	addServer(@Param('did') did: string, @Req() req: AuthedRequest) {
		return this.servers.create(personOf(req), did);
	}

	@Post(':did/test-servers/:testServer/reset')
	@BotRoute('write')
	@HttpCode(200)
	@ApiOperation({ summary: 'Clear the messages of a test server' })
	async resetServer(
		@Param('did') did: string,
		@Param('testServer') server: string,
		@Req() req: AuthedRequest
	) {
		await this.servers.reset(personOf(req), did, server);
		return { success: true };
	}

	@Delete(':did/test-servers/:testServer')
	@BotRoute('write')
	@ApiOperation({ summary: 'Delete a test server' })
	async deleteServer(
		@Param('did') did: string,
		@Param('testServer') server: string,
		@Req() req: AuthedRequest
	) {
		await this.servers.delete(personOf(req), did, server);
		return { success: true };
	}
}
