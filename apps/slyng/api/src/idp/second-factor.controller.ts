import { Body, Controller, HttpException, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { AuthedRequest } from '../auth/authed-request';
import { SkipServerAccess } from '../auth/server-access.decorator';
import { PasskeyAddDto, PasswordConfirmDto, TotpConfirmDto } from '../dto';
import { CredentialsService } from './credentials.service';
import { SecondFactorService } from './second-factor.service';

/**
 * Setting up two-factor sign-in. Every change starts with the password, and
 * with a second factor if there is one already: a stolen session must not be
 * able to swap it for the thief's own.
 */
@ApiTags('auth')
@Controller('account/second-factor')
@SkipServerAccess()
@UseGuards(ThrottlerGuard)
@Throttle({ default: { limit: 10, ttl: 60_000 } })
export class SecondFactorController {
	constructor(
		private readonly credentials: CredentialsService,
		private readonly secondFactor: SecondFactorService
	) {}

	@Post('totp')
	@ApiOperation({ summary: 'Begin adding an authenticator app' })
	async startTotp(@Req() req: AuthedRequest, @Body() body: PasswordConfirmDto) {
		const account = await this.confirm(req, body);
		return this.secondFactor.startTotp(this.did(req), account.username);
	}

	@Post('totp/confirm')
	@ApiOperation({ summary: 'Finish adding an authenticator app with its first code' })
	confirmTotp(@Req() req: AuthedRequest, @Body() body: TotpConfirmDto) {
		return this.secondFactor.confirmTotp(this.did(req), body.code);
	}

	@Post('passkey/options')
	@ApiOperation({ summary: 'Begin adding a passkey' })
	async passkeyOptions(@Req() req: AuthedRequest, @Body() body: PasswordConfirmDto) {
		const account = await this.confirm(req, body);
		return this.secondFactor.passkeyOptions(this.did(req), account.username);
	}

	@Post('passkey')
	@ApiOperation({ summary: 'Finish adding a passkey' })
	addPasskey(@Req() req: AuthedRequest, @Body() body: PasskeyAddDto) {
		return this.secondFactor.addPasskey(this.did(req), body);
	}

	@Post('backup-codes')
	@ApiOperation({ summary: 'Make new backup codes, replacing the old ones' })
	async backupCodes(@Req() req: AuthedRequest, @Body() body: PasswordConfirmDto) {
		await this.confirm(req, body);
		return this.secondFactor.newBackupCodes(this.did(req));
	}

	@Post(':id/remove')
	@ApiOperation({ summary: 'Remove an authenticator app or a passkey' })
	async remove(
		@Req() req: AuthedRequest,
		@Param('id') id: string,
		@Body() body: PasswordConfirmDto
	) {
		await this.confirm(req, body);
		await this.secondFactor.remove(this.did(req), id);
		return { success: true };
	}

	private async confirm(req: AuthedRequest, body: PasswordConfirmDto) {
		return (await this.credentials.verify(this.did(req), body.password, body.second_factor))
			.account;
	}

	private did(req: AuthedRequest): string {
		if (!req.user?.did) throw new HttpException('Not authenticated', 401);
		return req.user.did;
	}
}
