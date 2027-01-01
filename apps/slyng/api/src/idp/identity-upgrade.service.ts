import { HttpException, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import { createIdentity, createMoved, generateRootKeypair, isHashDid } from '@slyng/idp-crypto';
import type { IdentityChanged, IdentityMoveMode, IdentityMoveOverview } from '@slyng/types';
import { randomBytes } from 'node:crypto';
import { Subject } from 'rxjs';
import { RecordId } from 'surrealdb';
import { PlatformSessionRepository, UserRepository } from '../auth/user.repository';
import { describeError } from '../common/describe-error';
import { ChatGateway } from '../gateway/chat.gateway';
import { IdentityAliasRepository } from './identity-alias.repository';
import { IdentityUpgradeRepository, type Upgrade } from './identity-upgrade.repository';
import { IdpAuditService } from './idp-audit.service';
import { IdpCryptoService } from './idp-crypto.service';
import { IdpJwtService } from './idp-jwt.service';
import { IdentityRepository, type IdentityRow } from './idp.repository';
import { InstanceAdminService } from './instance-admin.service';
import { KvService } from './kv.service';
import { PlatformService } from './platform.service';
import { RegistryService } from './registry.service';
import { RootKeyService, signAs } from './root-key.service';
import { TransferRepository } from './transfer.repository';

const CONFIG = 'instance_config';
const MODE = 'identity_move';
const ATTEMPTS = 3;
const HOUR_MS = 60 * 60 * 1000;

/**
 * Moves accounts from an older ID, which contains the key that has to be
 * replaced, to a new one. The key itself stays: the second one is made from the
 * same seed, so the password and the recovery code go on opening the account.
 */
@Injectable()
export class IdentityUpgradeService implements OnApplicationBootstrap {
	private readonly logger = new Logger(IdentityUpgradeService.name);
	/** For whoever keeps something else under someone's ID. */
	readonly moved = new Subject<IdentityChanged>();
	/** Someone who signs in twice at once moves once. */
	private readonly underWay = new Map<string, Promise<string>>();
	private movingBots = false;
	private sweeping = false;

	constructor(
		private readonly config: ConfigService,
		private readonly repo: IdentityUpgradeRepository,
		private readonly aliases: IdentityAliasRepository,
		private readonly identities: IdentityRepository,
		private readonly users: UserRepository,
		private readonly sessions: PlatformSessionRepository,
		private readonly transfers: TransferRepository,
		private readonly crypto: IdpCryptoService,
		private readonly jwt: IdpJwtService,
		private readonly kv: KvService,
		private readonly platform: PlatformService,
		private readonly rootKey: RootKeyService,
		private readonly registry: RegistryService,
		private readonly admins: InstanceAdminService,
		private readonly audit: IdpAuditService,
		private readonly gateway: ChatGateway
	) {}

	onApplicationBootstrap(): void {
		// Not awaited: a large site shouldn't start later because of it.
		void this.sweepSince(24);
		void this.moveBots();
	}

	// ── Who may ─────────────────────────────────────────────────────────

	private async mode(): Promise<IdentityMoveMode> {
		return (await this.kv.get<IdentityMoveMode>(CONFIG, MODE)) ?? 'off';
	}

	async overview(): Promise<IdentityMoveOverview> {
		return { mode: await this.mode(), ...(await this.repo.count()) };
	}

	async setMode(admin: string, mode: IdentityMoveMode): Promise<void> {
		await this.kv.set(CONFIG, MODE, mode);
		void this.audit.record({
			actorDid: admin,
			action: 'identity_move_mode',
			targetKind: 'identity',
			metadata: { mode }
		});
		void this.moveBots();
	}

	/**
	 * Is a new ID waiting for this account? Not for one whose key is on a device,
	 * and not for someone who moved to another home and is signed in from there.
	 */
	async isOffered(did: string): Promise<boolean> {
		if (isHashDid(did)) return false;
		const mode = await this.mode();
		if (mode === 'off' || (mode === 'admins' && !(await this.admins.isAdmin(did)))) return false;
		const identity = await this.identities.findByDid(did);
		if (!identity?.aegis_ct) return false;
		const homes = [
			(await this.users.findOne({ did }))?.syr_instance_url,
			...(await this.sessions.findMany({ did })).map((s) => s.syr_instance_url)
		];
		return homes.every((url) => !url || new URL(url as string).origin === new URL(this.here()).origin);
	}

	// ── Moving ──────────────────────────────────────────────────────────

	/** While signing in, with a password that was checked. Never gets in the way of it. */
	async atSignIn(did: string, password: string): Promise<string> {
		try {
			return (await this.isOffered(did)) && !(await this.isBusy(did))
				? await this.move(did, password)
				: did;
		} catch (err) {
			this.logger.warn(`${did.slice(0, 24)}… keeps the older ID for now: ${describeError(err)}`);
			return this.aliases.current(did);
		}
	}

	/** Because someone asked for it, with a password that was checked. */
	async onRequest(did: string, password: string): Promise<string> {
		if (!(await this.isOffered(did))) {
			throw new HttpException("There's no new ID for this account right now", 409);
		}
		if (await this.isBusy(did)) {
			throw new HttpException('An export or import is running. Try again when it has finished.', 409);
		}
		return this.move(did, password).catch((err) => {
			this.logger.error(`Moving ${did.slice(0, 24)}… failed: ${describeError(err)}`);
			throw new HttpException("That didn't work, and nothing was changed. Try again later.", 500);
		});
	}

	/** An export or import works through the account's records one after the other. */
	private async isBusy(did: string): Promise<boolean> {
		const transfers = await this.transfers.findByDid(did);
		return transfers.some((t) => ['queued', 'working'].includes(t.status));
	}

	private move(did: string, password: string): Promise<string> {
		const running = this.underWay.get(did);
		if (running) return running;
		const moving = this.moveAccount(did, password).finally(() => this.underWay.delete(did));
		this.underWay.set(did, moving);
		return moving;
	}

	private async moveAccount(from: string, password: string): Promise<string> {
		const identity = await this.identities.findByDid(from);
		if (!identity) throw new Error('no such account');
		const { root } = await this.rootKey.current(from);
		const bundle = this.crypto.aegisBundleFromIdentity(identity);
		const upgrade = await this.crypto.withSeed({
			bundle,
			password,
			action: async (seed): Promise<Upgrade> => {
				const { did: to, genesis } = createIdentity(seed);
				if (genesis.root !== root) throw new Error("the stored key isn't the current one");
				const row = await this.platform.approve({
					did: to,
					platformOrigin: this.here(),
					platformName: 'Slyng',
					rootSignFn: (statement) => signAs(to, statement, seed)
				});
				const id = randomBytes(10).toString('hex');
				const token = this.jwt.generateAccessToken(
					{ userId: to, sessionId: `platform:${id}` },
					'30d'
				);
				const delegation = { id: new RecordId('delegated_key', id), row, token };
				return {
					from,
					to,
					genesis,
					moved: createMoved(from, to, seed),
					delegation,
					was: identity.aegis_ct
				};
			}
		});
		await this.store(upgrade);
		const { to } = upgrade;
		await this.registry
			.republishAfterRotation(to, (statement) =>
				this.crypto.withSeed({ bundle, password, action: (seed) => signAs(to, statement, seed) })
			)
			.catch((err) => this.logger.warn(`Registries not told yet: ${describeError(err)}`));
		return to;
	}

	private async store(upgrade: Upgrade): Promise<void> {
		const { from, to } = upgrade;
		for (let attempt = 1; ; attempt++) {
			try {
				await this.repo.upgrade(upgrade);
				break;
			} catch (err) {
				// Somebody else wrote to one of the rows at the same time.
				if (attempt === ATTEMPTS || !/conflict/i.test(describeError(err))) throw err;
			}
		}
		// From here on it has happened, whatever else goes wrong.
		this.aliases.remember(from, to);
		await this.gateway
			.changeIdentity(from, to)
			.catch((err) => this.logger.error(`A call may still be open: ${describeError(err)}`));
		this.moved.next({ from, to });
		setTimeout(() => void this.repo.sweep(from, to), 5_000).unref();
		void this.audit.record({
			actorDid: to,
			action: 'identity_move',
			targetKind: 'identity',
			targetId: to
		});
		this.logger.log(`${from.slice(0, 24)}… is ${to.slice(0, 24)}… now`);
	}

	/** Nobody has a bot's key, so this needs no one, and there is nothing to sign. */
	@Interval(60 * 60 * 1000)
	async moveBots(): Promise<void> {
		if (this.movingBots || (await this.mode()) !== 'everyone') return;
		this.movingBots = true;
		try {
			for (const { did: from } of await this.repo.findBots()) {
				if ((await this.mode()) !== 'everyone') return;
				const { privateKey } = await generateRootKeypair();
				const { did: to, genesis } = createIdentity(privateKey);
				privateKey.fill(0);
				await this.store({ from, to, genesis, moved: null, delegation: null, was: undefined }).catch(
					(err) => this.logger.error(`Bot ${from.slice(0, 24)}… not moved: ${describeError(err)}`)
				);
			}
		} finally {
			this.movingBots = false;
		}
	}

	/** It reads all messages for each account, so not often. */
	@Interval(HOUR_MS)
	sweepLate(): Promise<void> {
		return this.sweepSince(3);
	}

	private async sweepSince(hours: number): Promise<void> {
		if (this.sweeping) return;
		this.sweeping = true;
		try {
			const recent = (await this.aliases.findMany()).filter(
				(alias) => Date.now() - new Date(alias.created_at).getTime() < hours * HOUR_MS
			);
			for (const { did, to } of recent) await this.repo.sweep(did, to);
		} catch (err) {
			this.logger.warn(`Couldn't look for late rows: ${describeError(err)}`);
		} finally {
			this.sweeping = false;
		}
	}

	private here(): string {
		return this.config.get('PUBLIC_URL', 'http://localhost:5174').replace(/\/+$/, '');
	}
}
