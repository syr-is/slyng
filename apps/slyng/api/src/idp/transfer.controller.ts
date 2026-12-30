import {
	Body,
	Controller,
	Delete,
	Get,
	HttpException,
	Logger,
	Param,
	Post,
	Req,
	Res,
	UseGuards
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { AuthService } from '../auth/auth.service';
import type { AuthedRequest } from '../auth/authed-request';
import { Public } from '../auth/public.decorator';
import { SkipServerAccess } from '../auth/server-access.decorator';
import {
	IdentityExportDto,
	MoveRefDto,
	RegisterWithImportDto,
	StartImportDto,
	StartMoveDto
} from '../dto';
import { TransferService } from './transfer.service';

/** Taking an account's content out, and bringing it in. */
@ApiTags('identity')
@Controller()
export class TransferController {
	private readonly logger = new Logger(TransferController.name);

	constructor(
		private readonly transfers: TransferService,
		private readonly authService: AuthService
	) {}

	@SkipServerAccess()
	@Get('identity/transfers')
	@ApiOperation({ summary: 'Your latest export and import' })
	overview(@Req() req: AuthedRequest) {
		return this.transfers.overview(this.did(req));
	}

	@SkipServerAccess()
	@Delete('identity/transfers/:id')
	@ApiOperation({ summary: 'Cancel an export or import, or remove a finished one' })
	async cancel(@Req() req: AuthedRequest, @Param('id') id: string) {
		await this.transfers.cancel(this.did(req), id);
		return { success: true };
	}

	@SkipServerAccess()
	@Post('identity/export')
	@ApiOperation({ summary: 'Start an export of your account' })
	startExport(@Req() req: AuthedRequest) {
		return this.transfers.startExport(this.did(req));
	}

	@SkipServerAccess()
	@UseGuards(ThrottlerGuard)
	@Throttle({ default: { limit: 10, ttl: 60_000 } })
	@Post('identity/export/download')
	@ApiOperation({ summary: 'Sign a finished export and get a link to it' })
	download(@Req() req: AuthedRequest, @Body() body: IdentityExportDto) {
		return this.transfers.download(this.did(req), body);
	}

	@Public()
	@UseGuards(ThrottlerGuard)
	@Get('identity/export/file/:token')
	@ApiOperation({ summary: 'The file behind a download link' })
	async file(@Param('token') token: string, @Res() res: Response) {
		const { body, length, filename } = await this.transfers.open(token);
		res.set({
			'Content-Type': 'application/zip',
			'Content-Length': String(length),
			'Content-Disposition': `attachment; filename="${filename}"`,
			'Cache-Control': 'no-store'
		});
		// Headers are out by now, so a failure can only cut the file short.
		await pipeline(body, res).catch((err: NodeJS.ErrnoException) => {
			if (err.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
				this.logger.warn(`Export download stopped: ${err.message}`);
			}
		});
	}

	@SkipServerAccess()
	@Post('identity/import')
	@ApiOperation({ summary: 'Start an import into your account: where to upload the file' })
	startImport(@Req() req: AuthedRequest, @Body() body: StartImportDto) {
		return this.transfers.startImport(this.did(req), body);
	}

	@SkipServerAccess()
	@Post('identity/import/uploaded')
	@ApiOperation({ summary: 'The file is uploaded: import it' })
	importUploaded(@Req() req: AuthedRequest) {
		return this.transfers.importUploaded(this.did(req));
	}

	@Public()
	@UseGuards(ThrottlerGuard)
	@Throttle({ default: { limit: 5, ttl: 60_000 } })
	@Post('auth/import')
	@ApiOperation({ summary: 'Start moving an account here: where to upload its file' })
	startMove(@Body() body: StartMoveDto) {
		return this.transfers.startMove(body);
	}

	@Public()
	@UseGuards(ThrottlerGuard)
	@Throttle({ default: { limit: 10, ttl: 60_000 } })
	@Post('auth/import/uploaded')
	@ApiOperation({ summary: 'The file of a move is uploaded: check it' })
	moveUploaded(@Body() body: MoveRefDto) {
		return this.transfers.moveUploaded(body);
	}

	@Public()
	@UseGuards(ThrottlerGuard)
	// Asked again and again while the file is being checked.
	@Throttle({ default: { limit: 120, ttl: 60_000 } })
	@Post('auth/import/status')
	@ApiOperation({ summary: 'How a move is going' })
	moveStatus(@Body() body: MoveRefDto) {
		return this.transfers.moveStatus(body);
	}

	@Public()
	@UseGuards(ThrottlerGuard)
	@Throttle({ default: { limit: 5, ttl: 60_000 } })
	@Post('auth/register-with-import')
	@ApiOperation({ summary: 'Make the account from a checked file' })
	async registerWithImport(
		@Body() body: RegisterWithImportDto,
		@Res({ passthrough: true }) res: Response
	) {
		const { did, sessionId, bridge, recovery_code } = await this.transfers.registerWithImport(body);
		// Same options as local sign-in (local-auth.controller.ts).
		res.cookie('slyng_session', sessionId, {
			path: '/',
			httpOnly: true,
			secure: this.authService.isProduction(),
			sameSite: 'lax',
			maxAge: 30 * 24 * 60 * 60 * 1000
		});
		return { bridge, did, recovery_code };
	}

	private did(req: AuthedRequest): string {
		if (!req.user?.did) throw new HttpException('Not authenticated', 401);
		return req.user.did;
	}
}
