import {
	Body,
	Controller,
	Delete,
	ForbiddenException,
	Get,
	HttpCode,
	Param,
	Post,
	Put,
	Req
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { BotWebsiteSchema, SignInAnswerSchema, SignInQuerySchema } from '@slyng/types';
import type { AuthedRequest, AuthedUser } from '../auth/authed-request';
import { Public } from '../auth/public.decorator';
import { SkipServerAccess } from '../auth/server-access.decorator';
import { BotRoute } from '../bot-access/bot-route.decorator';
import { ConfirmDto, dto } from '../dto';
import { SiteKeyService } from '../idp/site-key.service';
import { SignInService } from './sign-in.service';
import { WebsiteService } from './website.service';

class BotWebsiteDto extends dto(BotWebsiteSchema) {}
class SignInQueryDto extends dto(SignInQuerySchema) {}
class SignInAnswerDto extends dto(SignInAnswerSchema) {}

function person(req: AuthedRequest): AuthedUser {
	if (!req.user?.session_id || req.user.bot) throw new ForbiddenException('Bots cannot do this');
	return req.user;
}

/** For the site's own page at `/sign-in`. */
@ApiTags('sign-in')
@Controller('sign-in')
@SkipServerAccess()
export class SignInController {
	constructor(
		private readonly signIn: SignInService,
		private readonly siteKey: SiteKeyService
	) {}

	@Public()
	@Post('signed-out')
	@HttpCode(200)
	@ApiOperation({ summary: 'What to do for a website while nobody is signed in' })
	signedOut(@Body() { query }: SignInQueryDto) {
		return this.signIn.signedOut(query);
	}

	@Post('ask')
	@HttpCode(200)
	@ApiOperation({ summary: 'What a website asks for, or where to go if you approved it before' })
	ask(@Body() { query }: SignInQueryDto, @Req() req: AuthedRequest) {
		this.assertOwnPage(req);
		return this.signIn.ask(person(req), query);
	}

	@Post('answer')
	@HttpCode(200)
	@ApiOperation({ summary: 'Let a website know you, or refuse' })
	answer(@Body() body: SignInAnswerDto, @Req() req: AuthedRequest) {
		this.assertOwnPage(req);
		return this.signIn.answer(person(req), body);
	}

	/**
	 * Browsers name the page that a POST comes from, and pages can't change that.
	 * So no other website, and no other app that may use the API, can say yes.
	 */
	private assertOwnPage(req: AuthedRequest): void {
		if (req.headers.origin !== this.siteKey.origin) {
			throw new ForbiddenException(`This only works on ${this.siteKey.origin}`);
		}
	}
}

/** For the bot's page on `/developers`. */
@ApiTags('bots')
@Controller('bots/:did/website')
@SkipServerAccess()
export class WebsiteController {
	constructor(private readonly websites: WebsiteService) {}

	@Get()
	@BotRoute('read')
	@ApiOperation({ summary: 'The website of a bot that people sign in to with Slyng' })
	view(@Param('did') did: string) {
		return this.websites.view(did);
	}

	@Put()
	@BotRoute('write')
	@ApiOperation({ summary: 'Register or change the website of a bot' })
	save(@Param('did') did: string, @Body() body: BotWebsiteDto, @Req() req: AuthedRequest) {
		return this.websites.save(person(req).did, did, body);
	}

	@Delete()
	@BotRoute('write')
	@ApiOperation({ summary: 'Remove the website, so nobody can sign in to it' })
	remove(@Param('did') did: string, @Req() req: AuthedRequest) {
		return this.websites.remove(person(req).did, did);
	}

	@Post('secrets')
	@BotRoute('secrets', { confirm: true })
	@ApiBody({ type: ConfirmDto })
	@ApiOperation({ summary: 'Make a secret for the website. It is shown once' })
	addSecret(@Param('did') did: string, @Req() req: AuthedRequest) {
		return this.websites.addSecret(person(req).did, did);
	}

	@Delete('secrets/:id')
	@BotRoute('secrets')
	@ApiOperation({ summary: 'End a secret at once' })
	removeSecret(@Param('did') did: string, @Param('id') id: string, @Req() req: AuthedRequest) {
		return this.websites.removeSecret(person(req).did, did, id);
	}
}
