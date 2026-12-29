import { Body, Controller, Get, HttpException, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { AuthedRequest } from '../auth/authed-request';
import { SkipServerAccess } from '../auth/server-access.decorator';
import { AccountDeletionDto } from '../dto';
import { AccountDeletionService } from './account-deletion.service';

@ApiTags('auth')
@Controller('account/deletion')
@SkipServerAccess()
@UseGuards(ThrottlerGuard)
export class AccountDeletionController {
	constructor(private readonly deletion: AccountDeletionService) {}

	@Get()
	@ApiOperation({ summary: 'What has to be sorted out before your account can be deleted' })
	check(@Req() req: AuthedRequest) {
		return this.deletion.check(this.did(req));
	}

	@Post()
	@Throttle({ default: { limit: 5, ttl: 60_000 } })
	@ApiOperation({ summary: 'Delete your account and everything it hosts here' })
	async delete(@Req() req: AuthedRequest, @Body() body: AccountDeletionDto) {
		await this.deletion.delete(this.did(req), body);
		return { success: true };
	}

	private did(req: AuthedRequest): string {
		if (!req.user?.did) throw new HttpException('Not authenticated', 401);
		return req.user.did;
	}
}
