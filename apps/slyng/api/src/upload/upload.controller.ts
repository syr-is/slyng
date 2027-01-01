import { Controller, Get, Post, Patch, Param, Body, Req, Res, HttpException } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import type { Response } from 'express';
import { UploadService } from './upload.service';
import { UploadFinalizeDto, UploadPresignDto } from '../dto';
import { AllowBots } from '../auth/server-access.decorator';
import type { AuthedRequest } from '../auth/authed-request';

@ApiTags('uploads')
@Controller('uploads')
export class UploadController {
	constructor(private readonly uploads: UploadService) {}

	@Post('presign')
	@AllowBots()
	@ApiOperation({ summary: 'Request a presigned URL for a direct S3 PUT upload' })
	async presign(
		@Body() body: UploadPresignDto,
		@Req() req: AuthedRequest
	) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		try {
			await this.uploads.checkChannel(userId, body.channel_id);
			return await this.uploads.requestPresign(userId, body);
		} catch (err) {
			if (err instanceof HttpException) throw err;
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 400);
		}
	}

	@Patch(':uploadId/finalize')
	@AllowBots()
	@ApiOperation({ summary: 'Finalize a pending upload after the PUT completes' })
	async finalize(
		@Param('uploadId') uploadId: string,
		@Body() body: UploadFinalizeDto,
		@Req() req: AuthedRequest,
		@Res({ passthrough: true }) res: Response
	) {
		const userId = req.user?.id;
		if (!userId) throw new HttpException('Unauthorized', 401);
		try {
			const result = await this.uploads.finalize(uploadId, userId, body);
			if (result && 'status' in result && result.status === 'finalizing') {
				res.status(202);
				return result;
			}
			return result;
		} catch (err) {
			throw new HttpException(err instanceof Error ? err.message : 'Failed', 400);
		}
	}

	@Get(':uploadId')
	@ApiOperation({ summary: 'Redirect to the underlying stored file' })
	async redirect(@Param('uploadId') uploadId: string, @Res() res: Response) {
		const record = await this.uploads.findById(uploadId);
		if (!record || record.status !== 'completed') {
			throw new HttpException('Upload not found', 404);
		}
		return res.redirect(302, record.url);
	}
}
