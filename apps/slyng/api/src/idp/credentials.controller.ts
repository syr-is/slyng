import { Body, Controller, Get, HttpException, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { AuthedRequest, AuthedUser } from '../auth/authed-request';
import { SkipServerAccess } from '../auth/server-access.decorator';
import { PasswordChangeDto, PasswordConfirmDto } from '../dto';
import { CredentialsService } from './credentials.service';

/** The signed-in person's own password and recovery code. */
@ApiTags('auth')
@Controller('account')
@SkipServerAccess()
@UseGuards(ThrottlerGuard)
export class CredentialsController {
	constructor(private readonly credentials: CredentialsService) {}

	@Get('security')
	@ApiOperation({ summary: 'Whether you have a password and a recovery code' })
	security(@Req() req: AuthedRequest) {
		return this.credentials.security(this.user(req).did);
	}

	@Post('password')
	@Throttle({ default: { limit: 5, ttl: 60_000 } })
	@ApiOperation({ summary: 'Change your password and end every other session' })
	async changePassword(@Req() req: AuthedRequest, @Body() body: PasswordChangeDto) {
		const user = this.user(req);
		await this.credentials.changePassword(user.did, body, user.session_id);
		return { success: true };
	}

	@Post('recovery-code')
	@Throttle({ default: { limit: 5, ttl: 60_000 } })
	@ApiOperation({ summary: 'Make a new recovery code, replacing the old one' })
	createRecoveryCode(@Req() req: AuthedRequest, @Body() body: PasswordConfirmDto) {
		return this.credentials.createRecoveryCode(
			this.user(req).did,
			body.password,
			body.second_factor
		);
	}

	private user(req: AuthedRequest): AuthedUser {
		if (!req.user?.did) throw new HttpException('Not authenticated', 401);
		return req.user;
	}
}
