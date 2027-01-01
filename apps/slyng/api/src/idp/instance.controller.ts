import { Body, Controller, Get, Header, HttpException, Param, Patch, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../auth/public.decorator';
import { SkipServerAccess } from '../auth/server-access.decorator';
import { IdentityMovePatchDto, InstanceLimitsPatchDto } from '../dto';
import { IdentityUpgradeService } from './identity-upgrade.service';
import { InstanceConfigService } from './instance-config.service';
import { InstanceAdminService } from './instance-admin.service';

/**
 * Instance-level control surface. The current upload limits are public (clients
 * read the per-file cap to validate before presigning, and show the storage
 * quota); changing them requires an instance admin (`local_account.role ===
 * 'ADMIN'`). `GET /api/instance/admin` lets the UI decide whether to show the
 * admin controls.
 */
@ApiTags('idp')
@Controller('instance')
export class InstanceController {
	constructor(
		private readonly instanceConfig: InstanceConfigService,
		private readonly admin: InstanceAdminService,
		private readonly upgrades: IdentityUpgradeService
	) {}

	private requireDid(req: Request): string {
		const did = (req as Request & { user?: { did?: string } }).user?.did;
		if (!did) throw new HttpException('Not authenticated', 401);
		return did;
	}

	private async assertAdmin(req: Request): Promise<void> {
		const did = this.requireDid(req);
		if (!(await this.admin.isAdmin(did))) throw new HttpException('Instance admin only', 403);
	}

	private clampInt(raw: string | undefined, fallback: number, lo: number, hi: number): number {
		const n = raw !== undefined ? parseInt(raw, 10) : NaN;
		if (Number.isNaN(n)) return fallback;
		return Math.min(hi, Math.max(lo, n));
	}

	@Public()
	@Get('limits')
	@Header('Cache-Control', 'public, max-age=30')
	@ApiOperation({ summary: 'Current instance upload limits (per-file cap + storage quota)' })
	async limits() {
		return { status: 'success', data: await this.instanceConfig.getLimits() };
	}

	@SkipServerAccess()
	@Get('admin')
	@ApiOperation({ summary: 'Whether the caller is an instance admin' })
	async adminStatus(@Req() req: Request) {
		const did = this.requireDid(req);
		return { status: 'success', data: { is_admin: await this.admin.isAdmin(did) } };
	}

	@SkipServerAccess()
	@Patch('limits')
	@ApiOperation({ summary: 'Update instance upload limits (admin only)' })
	async setLimits(@Req() req: Request, @Body() body: InstanceLimitsPatchDto) {
		await this.assertAdmin(req);
		if (body.max_file_size_mb !== undefined) {
			await this.instanceConfig.setMaxFileSizeMb(body.max_file_size_mb);
		}
		if (body.storage_limit_gb !== undefined) {
			await this.instanceConfig.setStorageLimitGb(body.storage_limit_gb);
		}
		if (body.bots_for_members !== undefined) {
			await this.instanceConfig.setBotsMayActForMembers(body.bots_for_members);
		}
		return { status: 'success', data: await this.instanceConfig.getLimits() };
	}

	@SkipServerAccess()
	@Get('identities')
	@ApiOperation({ summary: 'How many accounts have moved to a new ID (admin only)' })
	async identities(@Req() req: Request) {
		await this.assertAdmin(req);
		return { status: 'success', data: await this.upgrades.overview() };
	}

	@SkipServerAccess()
	@Patch('identities')
	@ApiOperation({ summary: 'Choose whose accounts may move to a new ID (admin only)' })
	async setIdentities(@Req() req: Request, @Body() body: IdentityMovePatchDto) {
		await this.assertAdmin(req);
		await this.upgrades.setMode(this.requireDid(req), body.mode);
		return { status: 'success', data: await this.upgrades.overview() };
	}

	@SkipServerAccess()
	@Get('users')
	@ApiOperation({ summary: 'Paginated local users with storage use (admin only)' })
	async users(
		@Req() req: Request,
		@Query('q') q?: string,
		@Query('role') role?: string,
		@Query('sort') sort?: string,
		@Query('order') order?: string,
		@Query('limit') limit?: string,
		@Query('offset') offset?: string
	) {
		await this.assertAdmin(req);
		const data = await this.admin.listUsers({
			q: q || undefined,
			role: role === 'ADMIN' || role === 'USER' ? role : undefined,
			sort: sort || undefined,
			order: order === 'asc' ? 'asc' : 'desc',
			limit: this.clampInt(limit, 25, 1, 100),
			offset: Math.max(0, this.clampInt(offset, 0, 0, Number.MAX_SAFE_INTEGER))
		});
		return { status: 'success', ...data };
	}

	@SkipServerAccess()
	@Get('users/:did/files')
	@ApiOperation({ summary: "Browse a user's library files (admin only)" })
	async userFiles(
		@Req() req: Request,
		@Param('did') did: string,
		@Query('search') search?: string,
		@Query('sort') sort?: string,
		@Query('order') order?: string,
		@Query('limit') limit?: string,
		@Query('offset') offset?: string
	) {
		await this.assertAdmin(req);
		const data = await this.admin.listUserFiles(decodeURIComponent(did), {
			search: search || undefined,
			sort: sort || undefined,
			order: order === 'asc' ? 'asc' : 'desc',
			limit: this.clampInt(limit, 25, 1, 100),
			offset: Math.max(0, this.clampInt(offset, 0, 0, Number.MAX_SAFE_INTEGER))
		});
		return { status: 'success', ...data };
	}
}
