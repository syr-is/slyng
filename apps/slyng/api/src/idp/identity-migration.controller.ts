import {
	Body,
	Controller,
	Get,
	HttpException,
	Post,
	Req,
	Res,
	UploadedFile,
	UseGuards,
	UseInterceptors
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { Public } from '../auth/public.decorator';
import { SkipServerAccess } from '../auth/server-access.decorator';
import { AuthService } from '../auth/auth.service';
import { IdentityExportService } from './identity-export.service';
import { IdentityImportService } from './identity-import.service';
import { IdentityExportDto, RegisterWithImportDto } from '../dto';

type AuthedRequest = Request & { user?: { did?: string } };

const SESSION_COOKIE = 'slyng_session';
/** Max upload size for an import bundle — matches the media-proxy 100 MB cap. */
const MAX_BUNDLE_BYTES = 100 * 1024 * 1024;

/**
 * Identity import / export (P11). Export streams a signed `.zip` of the
 * caller's owned content (password-gated: the root seed signs the bundle).
 * Import ingests such a bundle — either into a brand-new account
 * (register-with-import, an identity migration preserving the DID) or into the
 * caller's existing account (restore/merge your own backup).
 */
@ApiTags('identity')
@Controller()
export class IdentityMigrationController {
	constructor(
		private readonly exportService: IdentityExportService,
		private readonly importService: IdentityImportService,
		private readonly authService: AuthService
	) {}

	private setSessionCookie(res: Response, sessionId: string): void {
		res.cookie(SESSION_COOKIE, sessionId, {
			path: '/',
			httpOnly: true,
			secure: this.authService.isProduction(),
			// `lax`, not `none`. `none` sends this cookie on every cross-site request,
			// which is the whole CSRF surface: CORS blocks an attacker *reading* the
			// reply, but a cross-site form POST is a simple request with no preflight,
			// so bodyless authenticated POSTs still execute.
			//
			// `lax` still allows top-level GET navigations, which is what the OAuth
			// callback and the platform-consent redirect actually rely on, and
			// same-origin is unaffected — that is how the web app reaches the API.
			//
			// Cross-site clients keep working: the Tauri webview and the Rust/WASM
			// client send `Authorization: Bearer`, which `auth.guard.ts` accepts as
			// the same session at the same trust level.
			sameSite: 'lax',
			maxAge: 30 * 24 * 60 * 60 * 1000
		});
	}

	@SkipServerAccess()
	@Get('identity/export-info')
	@ApiOperation({ summary: 'Whether your export will be custodial-signed (needs password) or unsigned' })
	async exportInfo(@Req() req: AuthedRequest) {
		const did = req.user?.did;
		if (!did) throw new HttpException('Not authenticated', 401);
		return this.exportService.getExportInfo(did);
	}

	@SkipServerAccess()
	@Post('identity/export')
	@ApiOperation({ summary: 'Download an export bundle of your identity (custodial: password-gated + signed)' })
	async export(
		@Req() req: AuthedRequest,
		@Body() body: IdentityExportDto,
		@Res({ passthrough: false }) res: Response
	) {
		const did = req.user?.did;
		if (!did) throw new HttpException('Not authenticated', 401);
		const { zip, filename } = await this.exportService.exportIdentity(
			did,
			body.password,
			body.second_factor
		);
		res.setHeader('Content-Type', 'application/zip');
		res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
		res.setHeader('Content-Length', String(zip.length));
		res.setHeader('Cache-Control', 'no-store');
		res.end(Buffer.from(zip));
	}

	@Public()
	@UseGuards(ThrottlerGuard)
	@Throttle({ default: { limit: 5, ttl: 60_000 } })
	@Post('auth/register-with-import')
	@ApiConsumes('multipart/form-data')
	@UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_BUNDLE_BYTES } }))
	@ApiOperation({ summary: 'Create a new account from an export bundle (identity migration)' })
	async registerWithImport(
		@Body() body: RegisterWithImportDto,
		@UploadedFile() file: Express.Multer.File | undefined,
		@Res({ passthrough: true }) res: Response
	) {
		if (!file?.buffer?.length) throw new HttpException('An identity bundle file is required', 400);
		const { did, sessionId, bridge, recovery_code, imported } = await this.importService.registerWithImport(
			new Uint8Array(file.buffer),
			body.username,
			body.password,
			body.invite_code
		);
		this.setSessionCookie(res, sessionId);
		return { bridge, did, recovery_code, imported };
	}

	@SkipServerAccess()
	@Post('identity/import')
	@ApiConsumes('multipart/form-data')
	@UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_BUNDLE_BYTES } }))
	@ApiOperation({ summary: 'Restore/merge an export bundle into your current account' })
	async importIntoExisting(
		@Req() req: AuthedRequest,
		@UploadedFile() file: Express.Multer.File | undefined
	) {
		const did = req.user?.did;
		if (!did) throw new HttpException('Not authenticated', 401);
		if (!file?.buffer?.length) throw new HttpException('An identity bundle file is required', 400);
		return this.importService.importIntoExisting(did, new Uint8Array(file.buffer));
	}
}
