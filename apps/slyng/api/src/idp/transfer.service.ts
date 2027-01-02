import { HttpException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { currentRoot, verifyByRoot, type CurrentRoot, type RootHistory } from '@slyng/idp-crypto';
import {
	WsOp,
	type AegisBundle,
	type IdentityExportRequest,
	type MoveRef,
	type MoveUpload,
	type RegisterWithImport,
	type StartImport,
	type StartMove,
	type Transfer,
	type TransferOverview,
	type TransferUpload
} from '@slyng/types';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import type { Subscription } from 'rxjs';
import { ChatGateway } from '../gateway/chat.gateway';
import { AccountService, type NewLocalSession } from './account.service';
import { CredentialsService } from './credentials.service';
import { FeedService } from './feed.service';
import { IdentityUpgradeService } from './identity-upgrade.service';
import { IdpAuditService, type IdpAuditAction } from './idp-audit.service';
import { IdpCryptoService } from './idp-crypto.service';
import { IdpStorageService } from './idp-storage.service';
import { IdentityRepository, LocalAccountRepository, type IdentityRow } from './idp.repository';
import { RootKeyService, signAs, type RootSigned } from './root-key.service';
import { manifestPatches, signManifest, withPatches } from './signed-archive';
import { TransferRepository, type MovedAccount, type TransferRow } from './transfer.repository';
import { WorkerLinkService, type WorkerReport } from './worker-link.service';

const HOUR = 60 * 60 * 1000;
const UPLOAD_MS = 2 * HOUR;
const DOWNLOAD_MS = 10 * 60 * 1000;
const RETRIES = 5;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const localId = (row: TransferRow) => String(row.id.id);
const later = (ms: number) => new Date(Date.now() + ms);
const megabytes = (bytes: number) => `${Math.floor(bytes / 1024 ** 2)} MB`;

export function toTransfer(row: TransferRow, ahead = 0, live?: WorkerReport): Transfer {
	const working = row.status === 'working';
	const waiting = working || row.status === 'queued';
	return {
		id: localId(row),
		kind: row.kind,
		status: row.status,
		progress: working ? (live?.progress ?? row.progress ?? 0) : 0,
		eta_seconds: working ? ((live ? live.etaSeconds : row.eta_seconds) ?? null) : null,
		ahead: row.status === 'queued' ? ahead : 0,
		size: row.size ?? null,
		error: row.error ?? null,
		result: row.result ?? null,
		created_at: new Date(row.created_at).toISOString(),
		expires_at: row.expires_at && !waiting ? new Date(row.expires_at).toISOString() : null
	};
}

/**
 * Exports and imports of accounts. The work is done by slyng-worker: here jobs
 * are queued, people are told how theirs is going, and what needs a password
 * is done, which is signing an export and opening a moved account.
 */
@Injectable()
export class TransferService implements OnModuleInit, OnModuleDestroy {
	private readonly logger = new Logger(TransferService.name);
	private readonly maxBytes: number;
	/** Jobs known to have started, to tell the first report of each from the rest. */
	private readonly started = new Set<string>();
	/** Accounts being made. Two at once would undo each other. */
	private readonly making = new Set<string>();
	private readonly listening: Subscription[] = [];

	constructor(
		config: ConfigService,
		private readonly transfers: TransferRepository,
		private readonly workers: WorkerLinkService,
		private readonly storage: IdpStorageService,
		private readonly accounts: LocalAccountRepository,
		private readonly identities: IdentityRepository,
		private readonly accountService: AccountService,
		private readonly credentials: CredentialsService,
		private readonly crypto: IdpCryptoService,
		private readonly rootKey: RootKeyService,
		private readonly audit: IdpAuditService,
		private readonly gateway: ChatGateway,
		private readonly upgrades: IdentityUpgradeService,
		private readonly feed: FeedService
	) {
		this.maxBytes = Number(config.get('ACCOUNT_FILE_MAX_BYTES') || 2 * 1024 ** 3);
	}

	onModuleInit(): void {
		this.listening.push(
			this.workers.reports.subscribe((report) => {
				this.report(report).catch((err) =>
					this.logger.warn(`Couldn't pass on a report: ${(err as Error).message}`)
				);
			}),
			// A file from before is of an account that isn't there under that ID anymore.
			this.upgrades.moved.subscribe(({ from }) => {
				this.removeAll(from).catch((err) =>
					this.logger.warn(`An old export stays until it expires: ${(err as Error).message}`)
				);
			})
		);
	}

	onModuleDestroy(): void {
		for (const subscription of this.listening) subscription.unsubscribe();
	}

	async overview(did: string): Promise<TransferOverview> {
		const identity = await this.localIdentity(did);
		const rows = await this.transfers.findByDid(did);
		const latest = async (kind: TransferRow['kind']) => {
			const row = rows.find((r) => r.kind === kind);
			return row ? this.view(row) : null;
		};
		return {
			has_aegis: !!identity.aegis_ct,
			max_bytes: this.maxBytes,
			export: await latest('export'),
			import: await latest('import')
		};
	}

	// ── Export ──────────────────────────────────────────────────────────

	async startExport(did: string): Promise<Transfer> {
		const identity = await this.localIdentity(did);
		const now = new Date();
		const row = await this.start('export', did, {
			status: 'queued',
			queued_at: now,
			locked_key: identity.aegis_ct
		});
		this.workers.wake();
		this.record(did, 'account_export');
		return this.tell(row);
	}

	/** Sign the export, and make a link that downloads it for a while. */
	async download(did: string, input: IdentityExportRequest): Promise<{ url: string }> {
		const identity = await this.localIdentity(did);
		if (identity.aegis_ct) {
			if (!input.password) throw new HttpException('Your password is needed to sign the file', 400);
			await this.credentials.verify(did, input.password, input.second_factor);
		}
		const row = (await this.transfers.findByDid(did)).find((r) => r.kind === 'export');
		if (row?.status !== 'ready' || !row.file) {
			throw new HttpException('There is no export to download. Make a new one.', 404);
		}
		// The file holds the key as it was locked then, with the old password.
		if (row.locked_key !== identity.aegis_ct) {
			throw new HttpException(
				'Your password or key changed after this export was made. Make a new one.',
				409
			);
		}

		const token = randomBytes(32).toString('hex');
		const saved = await this.transfers.change(row, {
			signed_manifest: row.file.signed
				? await this.signedManifest(did, row, identity, input.password as string)
				: undefined,
			download_hash: hash(token),
			download_expires_at: later(DOWNLOAD_MS)
		});
		if (!saved) throw new HttpException('This export was just removed. Make a new one.', 409);
		this.record(did, 'account_export_download');
		return { url: `${this.accountService.getPublicUrl()}/api/identity/export/file/${token}` };
	}

	private async signedManifest(
		did: string,
		row: TransferRow,
		identity: IdentityRow,
		password: string
	): Promise<string> {
		const { manifest_data: start, manifest_len: length } = row.file!;
		const object = await this.storage.read(row.key, { start, length });
		if (!object) throw new HttpException('This export is gone. Make a new one.', 404);
		const unsigned = Buffer.concat(await object.body.toArray());
		const { root } = await this.rootKey.current(did);
		const signed = await signManifest(unsigned, did, async (payload) => ({
			signing_key: root,
			...(await this.crypto.withSeed({
				bundle: this.crypto.aegisBundleFromIdentity(identity),
				password,
				action: (seed) => signAs(did, payload, seed)
			}))
		}));
		return signed.toString('utf8');
	}

	/** The archive behind a download link. The token is all it takes. */
	async open(token: string): Promise<{ body: Readable; length: number; filename: string }> {
		const row = await this.transfers.findDownload(hash(token));
		const object = row?.did && row.file && (await this.storage.read(row.key));
		if (!row?.did || !row.file || !object) {
			throw new HttpException('This link has expired. Download the export again.', 404);
		}
		const account = await this.accounts.findByDid(row.did);
		const patches = row.signed_manifest
			? manifestPatches(row.file, Buffer.from(row.signed_manifest))
			: [];
		const date = new Date(row.created_at).toISOString().slice(0, 10);
		return {
			body: patches.length ? Readable.from(withPatches(object.body, patches)) : object.body,
			length: object.size,
			filename: `slyng-${account?.username ?? 'account'}-${date}.zip`
		};
	}

	// ── Import into your own account ────────────────────────────────────

	async startImport(did: string, { size }: StartImport): Promise<TransferUpload> {
		await this.localIdentity(did);
		this.checkSize(size);
		const row = await this.start('import', did, { status: 'uploading', size });
		return { transfer: await this.tell(row), upload_url: await this.uploadUrl(row) };
	}

	async importUploaded(did: string): Promise<Transfer> {
		const row = (await this.transfers.findByDid(did)).find((r) => r.kind === 'import');
		if (!row) throw this.gone();
		const queued = await this.queueUpload(row);
		if (row.status === 'uploading') this.record(did, 'account_import');
		return this.tell(queued);
	}

	async cancel(did: string, id: string): Promise<void> {
		const row = await this.transfers.get(id);
		if (row?.did !== did) throw this.gone();
		await this.remove(await this.transfers.discard({ did, id: row.id }));
	}

	/** Everything of someone whose account is going away. */
	async removeAll(did: string): Promise<void> {
		await this.remove(await this.transfers.discard({ did }));
	}

	// ── Moving an account here ──────────────────────────────────────────

	async startMove({ size, invite_code }: StartMove): Promise<MoveUpload> {
		await this.accountService.assertMayRegister(invite_code);
		this.checkSize(size);
		const token = randomBytes(32).toString('hex');
		const row = await this.start('import', null, {
			status: 'uploading',
			size,
			token_hash: hash(token)
		});
		return { transfer: await this.view(row), upload_url: await this.uploadUrl(row), token };
	}

	async moveUploaded(ref: MoveRef): Promise<Transfer> {
		return this.view(await this.queueUpload(await this.move(ref)));
	}

	async moveStatus(ref: MoveRef): Promise<Transfer> {
		return this.view(await this.move(ref));
	}

	/** Make the account from a checked file. Its content follows in the background. */
	async registerWithImport(input: RegisterWithImport): Promise<NewLocalSession> {
		const row = await this.move(input);
		if (row.did) {
			throw new HttpException('This account was already made. Sign in instead.', 409);
		}
		if (row.status !== 'checked' || !row.bundle) {
			throw new HttpException("This file hasn't been checked yet", 409);
		}
		const { did, identity, display_name } = row.bundle;
		if (!identity.aegis?.ct) {
			throw new HttpException(
				"This file doesn't hold the account's key, which is still on your own device. Sign in with that device first, then import the file in Settings.",
				400
			);
		}
		if (this.making.has(did)) throw new HttpException('This account is being made right now', 409);
		this.making.add(did);
		try {
			const aegisBundle: AegisBundle = { ...identity.aegis, pub: identity.public_key };
			// The worker went through these. The oldest files have none it could check.
			const rotations =
				row.bundle.verification === 'legacy-unverified' ? [] : (identity.rotation_chain ?? []);
			const history = { genesis: identity.genesis, rotations };
			await this.assertSeedOwnership(did, aegisBundle, input.password, history);
			// Not cleared away while the account is being made.
			const held = await this.transfers.change(row, { expires_at: later(HOUR) });
			if (!held) throw this.gone();
			const session = await this.accountService.provisionImportedAccount({
				username: input.username,
				password: input.password,
				did,
				publicKey: identity.genesis?.root ?? did.slice('did:syr:'.length),
				genesis: identity.genesis,
				aegisBundle,
				rotations,
				displayName: display_name ?? undefined,
				inviteCode: input.invite_code
			});
			await this.queueContent(held, did);
			this.record(did, 'account_import');
			return session;
		} finally {
			this.making.delete(did);
		}
	}

	/** The account exists by now, so this doesn't give up at the first problem. */
	private async queueContent(row: TransferRow, did: string): Promise<void> {
		for (let attempt = 1; ; attempt++) {
			try {
				const queued = await this.transfers.change(row, { did, active: did, ...this.queued() });
				// A lost answer to an earlier attempt looks like a changed row.
				if (!queued && (await this.transfers.get(localId(row)))?.did !== did) {
					throw new Error('its row is gone');
				}
				this.workers.wake();
				return;
			} catch (err) {
				this.logger.error(`Moved account without its content yet: ${(err as Error).message}`);
				if (attempt === RETRIES) {
					throw new HttpException(
						"Your account was made, but its content couldn't be brought over. Sign in and import the file again in Settings.",
						503
					);
				}
				await new Promise((r) => setTimeout(r, 250 * 2 ** attempt));
			}
		}
	}

	/**
	 * The password opens the key, and by what the file says about the ID it is
	 * the one the account has now: only its owner gets this far.
	 */
	private async assertSeedOwnership(
		did: string,
		bundle: AegisBundle,
		password: string,
		history: RootHistory
	): Promise<void> {
		let root: CurrentRoot;
		try {
			root = currentRoot(did, history);
		} catch {
			throw new HttpException('The key in this file is damaged', 400);
		}
		const probe = 'slyng-import-ownership-probe';
		let signed: RootSigned;
		try {
			signed = await this.crypto.withSeed({
				bundle,
				password,
				action: (seed) => signAs(did, probe, seed)
			});
		} catch {
			throw new HttpException('That password is wrong for this account', 401);
		}
		if (!verifyByRoot(probe, signed, root)) {
			throw new HttpException("The key in this file isn't the account's", 400);
		}
	}

	/** Without the right token there is no such move, whatever the ID. */
	private async move({ id, token }: MoveRef): Promise<TransferRow> {
		const row = await this.transfers.get(id);
		const known = Buffer.from(row?.token_hash ?? '');
		const given = Buffer.from(hash(token));
		if (!row || known.length !== given.length || !timingSafeEqual(known, given)) throw this.gone();
		return row;
	}

	// ── Shared ──────────────────────────────────────────────────────────

	private async start(
		kind: TransferRow['kind'],
		did: string | null,
		fields: Partial<TransferRow>
	): Promise<TransferRow> {
		// An upload that was left behind shouldn't be in the way.
		if (did) await this.remove(await this.transfers.discard({ did, status: 'uploading' }));
		const id = randomBytes(16).toString('hex');
		const now = new Date();
		const row = await this.transfers.start(id, {
			kind,
			...(did && { did }),
			active: did ?? `move:${id}`,
			key: `transfers/${randomBytes(16).toString('hex')}.zip`,
			attempts: 0,
			created_at: now,
			updated_at: now,
			...(fields.status === 'uploading' && { expires_at: later(UPLOAD_MS) }),
			...fields
		});
		if (!row) {
			throw new HttpException(
				'An export or import is already running. Wait for it to finish.',
				409
			);
		}
		if (did) await this.remove(await this.transfers.discard({ did, kind }, row.id));
		return row;
	}

	private async queueUpload(row: TransferRow): Promise<TransferRow> {
		// Asked twice, because the first answer got lost.
		if (row.status !== 'uploading') return row;
		const object = await this.storage.headObject(row.key);
		if (!object) throw new HttpException("The file didn't arrive. Upload it again.", 400);
		const size = object.ContentLength ?? 0;
		this.checkSize(size);
		const queued = await this.transfers.change(row, { size, ...this.queued() });
		if (!queued) throw this.gone();
		this.workers.wake();
		return queued;
	}

	private queued(): Partial<TransferRow> {
		return { status: 'queued', queued_at: new Date(), attempts: 0, expires_at: undefined };
	}

	/** Rows that were discarded: their files go too, and the queue moves up. */
	private async remove(rows: TransferRow[]): Promise<void> {
		await Promise.all(rows.map((row) => this.storage.deleteObject(row.key)));
		if (rows.some((row) => row.status === 'queued')) await this.tellQueue();
	}

	private async report(report: WorkerReport): Promise<void> {
		const row = await this.transfers.get(report.transferId);
		if (report.status === 'STATUS_WORKING') {
			// Sent before the job ended, or by a worker that lost it.
			if (row?.status !== 'working') return;
			this.push(row, 0, report);
			if (this.started.has(report.transferId)) return;
			this.started.add(report.transferId);
		} else {
			this.started.delete(report.transferId);
			if (row) await this.tell(row);
			// The worker doesn't know of hashtags.
			if (row?.kind === 'import') {
				void this.feed
					.fillTags()
					.catch((err: Error) => this.logger.error(`Hashtags failed: ${err.message}`));
			}
		}
		await this.tellQueue();
	}

	private async tellQueue(): Promise<void> {
		(await this.transfers.findQueued()).forEach((row, ahead) => this.push(row, ahead));
	}

	private async tell(row: TransferRow): Promise<Transfer> {
		return this.push(row, await this.ahead(row));
	}

	/** Only ever to the person it belongs to. A move has nobody to tell yet. */
	private push(row: TransferRow, ahead: number, live?: WorkerReport): Transfer {
		const d = toTransfer(row, ahead, live);
		if (row.did) this.gateway.emitToUser(row.did, { op: WsOp.TRANSFER_UPDATE, d });
		return d;
	}

	private async view(row: TransferRow): Promise<Transfer> {
		return toTransfer(row, await this.ahead(row));
	}

	private async ahead(row: TransferRow): Promise<number> {
		return row.status === 'queued' && row.queued_at
			? this.transfers.countQueuedBefore(row.queued_at)
			: 0;
	}

	private uploadUrl(row: TransferRow): Promise<string> {
		return this.storage.presignPut(row.key, 'application/zip', undefined, UPLOAD_MS / 1000);
	}

	private async localIdentity(did: string): Promise<IdentityRow> {
		const identity = await this.identities.findByDid(did);
		if (!identity) throw new HttpException("Your account isn't on this server", 404);
		return identity;
	}

	private checkSize(size: number): void {
		if (size > this.maxBytes) {
			throw new HttpException(
				`This file is too big. The limit here is ${megabytes(this.maxBytes)}.`,
				413
			);
		}
	}

	private gone(): HttpException {
		return new HttpException('This export or import is no longer here. Start again.', 404);
	}

	private record(did: string, action: IdpAuditAction): void {
		void this.audit.record({ actorDid: did, action, targetKind: 'identity', targetId: did });
	}
}
