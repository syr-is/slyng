import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { InstanceUsersPage, OwnedUploadsPage } from '@slyng/types';
import { LibraryUploadRepository } from './idp-content.repository';
import { LibraryService } from './library.service';
import { LocalAccountRepository } from './idp.repository';

const SORTABLE_USER_FIELDS = new Set(['username', 'created_at', 'role']);

/**
 * Instance-admin browsing (admin-guarded at the controller): a paginated local
 * user table annotated with each account's storage use + file count, and a
 * read-through into any user's file library. Storage stats are computed per
 * page (one small aggregate per row) rather than maintained as a counter.
 */
@Injectable()
export class InstanceAdminService {
	constructor(
		private readonly accounts: LocalAccountRepository,
		private readonly uploads: LibraryUploadRepository,
		private readonly library: LibraryService,
		private readonly config: ConfigService
	) {}

	/**
	 * An account is an instance admin if its `local_account.role` is `ADMIN`, or
	 * its username is listed in `SLYNG_ADMIN_USERNAMES` (comma-separated). The env
	 * list is the bootstrap so the operator can grant themselves admin without a
	 * DB edit; role-based admins are for a future admin-management UI.
	 *
	 * `findByDid` only ever resolves a **local** account (federated users have no
	 * `local_account` row), and DIDs are unique — so a same-username user from
	 * another instance can never match here. The username comparison is
	 * **case-sensitive** on purpose: usernames are case-sensitively unique, so an
	 * exact match resolves to exactly one account; a lowercased match would let a
	 * case-variant registration (e.g. "Alice" against an admin "alice") escalate.
	 */
	async isAdmin(did: string): Promise<boolean> {
		const acct = await this.accounts.findByDid(did);
		if (!acct) return false;
		if (acct.role === 'ADMIN') return true;
		const envAdmins = (this.config.get<string>('SLYNG_ADMIN_USERNAMES', '') || '')
			.split(',')
			.map((s) => s.trim())
			.filter(Boolean);
		return envAdmins.includes(acct.username);
	}

	/** Everyone who is an admin, for news that is only for them. */
	async adminDids(): Promise<string[]> {
		const names = (this.config.get<string>('SLYNG_ADMIN_USERNAMES', '') || '')
			.split(',')
			.map((s) => s.trim())
			.filter(Boolean);
		const found = await Promise.all([
			this.accounts.findMany({ role: 'ADMIN' }),
			...names.map((username) => this.accounts.findMany({ username }))
		]);
		return [...new Set(found.flat().flatMap((account) => account.did ?? []))];
	}

	async listUsers(opts: {
		q?: string;
		role?: 'USER' | 'ADMIN';
		sort?: string;
		order?: 'asc' | 'desc';
		limit: number;
		offset: number;
	}): Promise<InstanceUsersPage> {
		const sort = SORTABLE_USER_FIELDS.has(opts.sort ?? '')
			? { field: opts.sort as string, order: opts.order ?? 'asc' }
			: { field: 'created_at', order: 'desc' as const };

		const { items, total } = await this.accounts.findPage(opts.role ? { role: opts.role } : {}, {
			search: opts.q ? { fields: ['username'], query: opts.q } : undefined,
			sort,
			limit: opts.limit,
			offset: opts.offset
		});

		const rows = await Promise.all(
			items.map(async (a) => {
				const stats = a.did ? await this.uploads.statsByDid(a.did) : { bytes: 0, files: 0 };
				return {
					did: a.did ?? '',
					username: a.username,
					role: a.role,
					created_at: new Date(a.created_at).toISOString(),
					storage_bytes: stats.bytes,
					file_count: stats.files
				};
			})
		);
		return { items: rows, total };
	}

	/** Every library file a given user has (all folders), paginated + searchable. */
	async listUserFiles(
		did: string,
		opts: {
			search?: string;
			sort?: string;
			order?: 'asc' | 'desc';
			limit: number;
			offset: number;
		}
	): Promise<OwnedUploadsPage> {
		return this.library.listFiles(did, {
			folderId: undefined, // flatten across folders for the admin view
			search: opts.search,
			sort: opts.sort,
			order: opts.order,
			limit: opts.limit,
			offset: opts.offset
		});
	}
}
