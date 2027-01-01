import {
	Body,
	Controller,
	Delete,
	ForbiddenException,
	Get,
	NotFoundException,
	Param,
	Post,
	Req
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthedRequest } from '../auth/authed-request';
import { AllowBots, SkipServerAccess } from '../auth/server-access.decorator';
import { EndBotKeyDto, PermissionAnswerDto, RegisterBotKeyDto } from '../dto';
import { SiteKeyService } from '../idp/site-key.service';
import { BotRepository } from '../integration/integration.repository';
import { BotKeyService, type KeyActor } from './bot-key.service';
import { ReadersService } from './readers.service';
import { RequestsService } from './requests.service';

@ApiTags('bot grants')
@Controller()
export class BotGrantsController {
	constructor(
		private readonly requests: RequestsService,
		private readonly keys: BotKeyService,
		private readonly readers: ReadersService,
		private readonly bots: BotRepository,
		private readonly siteKey: SiteKeyService
	) {}

	// ── Asking ──────────────────────────────────────────────────────────

	@Post('grant-requests')
	@SkipServerAccess()
	@AllowBots()
	@ApiOperation({ summary: 'A bot asks someone to let it know them or act for them' })
	ask(@Body() body: Record<string, unknown>, @Req() req: AuthedRequest) {
		return this.requests.ask(this.bot(req), body);
	}

	@Get('grant-requests/:id/answer')
	@SkipServerAccess()
	@AllowBots()
	@ApiOperation({ summary: 'What came of a request, for the bot that made it' })
	async answer(@Param('id') id: string, @Req() req: AuthedRequest) {
		return { answer: await this.requests.answerTo(this.bot(req), id) };
	}

	@Get('grant-requests/:id')
	@SkipServerAccess()
	@ApiOperation({ summary: 'What the permission screen shows, for the person who was asked' })
	show(@Param('id') id: string, @Req() req: AuthedRequest) {
		return this.requests.show(this.person(req), id);
	}

	@Post('grant-requests/:id/allow')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Allow a bot some of what it asked for' })
	allow(@Param('id') id: string, @Body() body: PermissionAnswerDto, @Req() req: AuthedRequest) {
		return this.requests.allow(this.person(req), id, body);
	}

	@Post('grant-requests/:id/refuse')
	@SkipServerAccess()
	@ApiOperation({ summary: 'Refuse, which also keeps the bot from asking again for an hour' })
	refuse(@Param('id') id: string, @Req() req: AuthedRequest) {
		return this.requests.refuse(this.person(req), id);
	}

	// ── The bot's own key ───────────────────────────────────────────────

	@Get('bots/:did/key')
	@SkipServerAccess()
	@AllowBots()
	@ApiOperation({ summary: "A bot's own public key. Bots use `@me`" })
	async key(@Param('did') did: string, @Req() req: AuthedRequest) {
		const { bot_did } = await this.keyActor(req, did);
		return { key: await this.keys.get(bot_did), site: this.siteKey.origin };
	}

	@Post('bots/:did/key/challenge')
	@SkipServerAccess()
	@AllowBots()
	@ApiOperation({ summary: 'A text to sign with a new key, good for once and 10 minutes' })
	async challenge(@Param('did') did: string, @Req() req: AuthedRequest) {
		return this.keys.challenge((await this.keyActor(req, did)).bot_did);
	}

	@Post('bots/:did/key')
	@SkipServerAccess()
	@AllowBots()
	@ApiOperation({ summary: "Register a bot's key. Only its creator can replace one" })
	async register(
		@Param('did') did: string,
		@Body() body: RegisterBotKeyDto,
		@Req() req: AuthedRequest
	) {
		const { bot_did, by } = await this.keyActor(req, did);
		return { key: await this.keys.register(bot_did, by, body), site: this.siteKey.origin };
	}

	@Delete('bots/:did/key')
	@SkipServerAccess()
	@ApiOperation({ summary: "End a bot's key" })
	async end(@Param('did') did: string, @Body() body: EndBotKeyDto, @Req() req: AuthedRequest) {
		const owner = this.person(req);
		const { bot_did } = await this.keyActor(req, did);
		await this.keys.remove(bot_did, owner, body);
		return { success: true };
	}

	// ── Conversations ───────────────────────────────────────────────────

	@Get('channels/:channelId/bots')
	@ApiOperation({ summary: 'Bots that somebody in this direct message lets read along' })
	reading(@Param('channelId') channelId: string, @Req() req: AuthedRequest) {
		return this.readers.list(this.person(req), channelId);
	}

	private person(req: AuthedRequest): string {
		if (!req.user || req.user.bot) throw new ForbiddenException('Bots cannot do this');
		return req.user.did;
	}
	private bot(req: AuthedRequest): string {
		if (!req.user?.bot) throw new ForbiddenException('Only bots can do this');
		return req.user.did;
	}

	private async keyActor(
		req: AuthedRequest,
		did: string
	): Promise<{ bot_did: string; by: KeyActor }> {
		if (req.user?.bot) {
			if (did !== '@me' && did !== req.user.did) throw new NotFoundException('Bot not found');
			return { bot_did: req.user.did, by: { bot: true } };
		}
		const owner = this.person(req);
		const bot = await this.bots.findOne({ did, owner_id: owner });
		if (!bot) throw new NotFoundException('Bot not found');
		return { bot_did: did, by: { owner } };
	}
}
