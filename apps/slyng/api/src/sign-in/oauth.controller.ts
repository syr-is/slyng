import {
	Body,
	Controller,
	Get,
	Header,
	HttpCode,
	HttpException,
	Post,
	Req,
	Res
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../auth/public.decorator';
import { SiteKeyService } from '../idp/site-key.service';
import { errorPage, PAGE_HEADERS } from './error-page';
import { OAuthError } from './oauth-error';
import { SignInService, type Fields } from './sign-in.service';

/**
 * What websites and their servers use. All of it is at the root of the site, and
 * none of it looks at who is signed in: that is for the page at `/sign-in`.
 */
@ApiTags('sign-in')
@Controller()
@Public()
export class OAuthController {
	constructor(
		private readonly signIn: SignInService,
		private readonly siteKey: SiteKeyService
	) {}

	@Get('.well-known/openid-configuration')
	@Header('Cache-Control', 'public, max-age=300')
	@ApiOperation({ summary: 'Where everything for Sign in with Slyng is' })
	discovery() {
		return this.signIn.discovery();
	}

	@Get('oauth/jwks.json')
	@Header('Cache-Control', 'public, max-age=300')
	@ApiOperation({ summary: 'The key that ID tokens are signed with' })
	jwks() {
		return this.siteKey.jwks();
	}

	@Get('oauth/authorize')
	@ApiOperation({ summary: 'Where a website sends people to sign in' })
	authorize(@Req() req: Request, @Res() res: Response) {
		return this.leave(req.url.split('?').slice(1).join('?'), res);
	}

	@Post('oauth/authorize')
	@ApiOperation({ summary: 'The same, from a form' })
	authorizeForm(@Body() body: Fields, @Res() res: Response) {
		const fields = Object.entries(body ?? {}).flatMap(([name, value]) =>
			[value].flat().map((one) => [name, String(one)])
		);
		return this.leave(new URLSearchParams(fields).toString(), res);
	}

	@Post('oauth/token')
	@HttpCode(200)
	@ApiOperation({ summary: 'Swap a code for an ID token' })
	token(@Req() req: Request, @Body() body: Fields, @Res() res: Response) {
		return this.reply(res, 'Basic', async () =>
			this.signIn.exchange(
				await this.signIn.client(req.headers.authorization, body ?? {}),
				body ?? {}
			)
		);
	}

	@Get('oauth/userinfo')
	@ApiOperation({ summary: 'What the person shares with the website, as it is now' })
	userinfo(@Req() req: Request, @Res() res: Response) {
		return this.reply(res, 'Bearer', () => this.signIn.userinfo(req.headers.authorization));
	}

	@Post('oauth/userinfo')
	@HttpCode(200)
	@ApiOperation({ summary: 'The same, for libraries that send a form' })
	userinfoForm(@Req() req: Request, @Res() res: Response) {
		return this.userinfo(req, res);
	}

	@Post('oauth/revoke')
	@HttpCode(200)
	@ApiOperation({ summary: 'End an access token' })
	revoke(@Req() req: Request, @Body() body: Fields, @Res() res: Response) {
		return this.reply(res, 'Basic', async () => {
			const client = await this.signIn.client(req.headers.authorization, body ?? {});
			await this.signIn.revoke(client, body ?? {});
			return {};
		});
	}

	private async leave(query: string, res: Response): Promise<void> {
		res.set(PAGE_HEADERS);
		try {
			res.redirect(303, await this.signIn.authorize(query));
		} catch (err) {
			if (!(err instanceof HttpException)) throw err;
			res.status(err.getStatus()).type('html').send(errorPage(err.message));
		}
	}

	private async reply(
		res: Response,
		scheme: 'Basic' | 'Bearer',
		run: () => Promise<object>
	): Promise<void> {
		res.set({ 'Cache-Control': 'no-store', Pragma: 'no-cache' });
		try {
			res.json(await run());
		} catch (err) {
			if (!(err instanceof OAuthError)) throw err;
			if (err.getStatus() === 401) {
				const why = scheme === 'Bearer' ? `, error="${err.error}"` : '';
				res.set('WWW-Authenticate', `${scheme} realm="slyng"${why}`);
			}
			res.status(err.getStatus()).json(err.getResponse());
		}
	}
}
