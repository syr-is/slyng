import { Body, Controller, Get, HttpException, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { AuthedRequest } from '../auth/authed-request';
import { SkipServerAccess } from '../auth/server-access.decorator';
import { PasswordConfirmDto } from '../dto';
import { CredentialsService } from './credentials.service';
import { IdentityUpgradeService } from './identity-upgrade.service';

function didOf(req: AuthedRequest): string {
	if (!req.user?.did) throw new HttpException('Not authenticated', 401);
	return req.user.did;
}

/** Your own account getting a new ID. */
@ApiTags('idp')
@Controller('identity/upgrade')
@SkipServerAccess()
@UseGuards(ThrottlerGuard)
export class IdentityUpgradeController {
	constructor(
		private readonly upgrades: IdentityUpgradeService,
		private readonly credentials: CredentialsService
	) {}

	@Get()
	@ApiOperation({ summary: 'Whether your account can move to a new ID' })
	async offer(@Req() req: AuthedRequest) {
		return { status: 'success', data: { offered: await this.upgrades.isOffered(didOf(req)) } };
	}

	@Post()
	@Throttle({ default: { limit: 5, ttl: 60_000 } })
	@ApiOperation({ summary: 'Move your account to a new ID' })
	async upgrade(@Req() req: AuthedRequest, @Body() body: PasswordConfirmDto) {
		const did = didOf(req);
		await this.credentials.verify(did, body.password, body.second_factor);
		return { status: 'success', data: { did: await this.upgrades.onRequest(did, body.password) } };
	}
}
