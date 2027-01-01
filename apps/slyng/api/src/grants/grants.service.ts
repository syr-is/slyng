import {
	BadRequestException,
	ConflictException,
	Injectable,
	Logger,
	NotFoundException,
	type OnModuleDestroy,
	type OnModuleInit
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import {
	canonicalize,
	hashBody,
	idOf,
	isAbility,
	randomText,
	covers,
	isInServers,
	type AbilityId,
	type Action,
	type ActionBody,
	type ActionTarget,
	type Approval,
	type Grant,
	type GrantErrorCode,
	type HolderKind,
	type Receipt,
	type Revocation,
	type Signed
} from '@slyng/key-trees';
import {
	approvalId,
	PublicKeySchema,
	SignedCallSchema,
	verify,
	type Evidence,
	type Result
} from '@slyng/key-trees/verify';
import {
	hasPermission,
	Permissions,
	WsOp,
	type GrantUpdate,
	type PermissionName
} from '@slyng/types';
import { Subject, type Subscription } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { MemberAccessService } from '../auth/member-access.service';
import { PlatformSessionRepository } from '../auth/user.repository';
import { hashToken } from '../common/access-token';
import { describeError } from '../common/describe-error';
import { ChatGateway } from '../gateway/chat.gateway';
import { IdentityUpgradeService } from '../idp/identity-upgrade.service';
import { IdpAuditService } from '../idp/idp-audit.service';
import { DelegatedKeyRepository, type DelegatedKeyRow } from '../idp/idp.repository';
import { InstanceConfigService } from '../idp/instance-config.service';
import { PlatformService } from '../idp/platform.service';
import { RootKeyService } from '../idp/root-key.service';
import { SiteKeyService } from '../idp/site-key.service';
import { BotRepository } from '../integration/integration.repository';
import { RoleService } from '../role/role.service';
import { ServerRepository } from '../server/server.repository';
import type { Write } from '../db/base.repository';
import { ConnectionsService } from './connections.service';
import { GrantError, problemWith } from './grant-error';
import {
	KeyGrantRepository,
	KeyRevocationRepository,
	SignedActionRepository,
	UsedNonceRepository,
	type EndReason,
	type KeyGrantRow,
	type SignedActionRow
} from './grants.repository';
import { rootsOf } from './roots';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Longer than an action can be used at all, whatever the clocks say. */
const NONCE_MS = 15 * 60 * 1000;

/** Who an action came from, by how they are connected. Never taken from the action. */
export type Caller = { did: string; session_id: string } | { bot_did: string };

/** What the request does, worked out by the site from the request itself. */
export interface Doing {
	/** Such as `messages.send`, or `reactions.add` for what `reactions.*` covers. */
	action: string;
	target: ActionTarget;
	body: ActionBody | null;
	/**
	 * What the person needs in that server and channel. Most abilities have one
	 * already. `members.moderate` and `servers.manage` can be many things, so
	 * they are refused without.
	 */
	permission?: PermissionName;
}

/** An action that may be done now. Do it, then hand this to `record`. */
export interface Accepted {
	action: Signed<Action>;
	action_id: string;
	/** Who it is done for. Their ID of today. */
	did: string;
	/** The bot that does it, for them or as itself. */
	bot_did?: string;
	holder_kind: SignedActionRow['holder_kind'];
	salt: string | null;
	approval?: Approval;
	/** The only ones the grant covers, if it is limited to some. */
	servers?: string[];
}

export interface EndOptions {
	reason: EndReason;
	/** "This bot did something it shouldn't have": from `since` on, nothing it signed counts. */
	compromised?: { since?: Date };
}

/** What everybody needs who uses an ability in a server. */
const NEEDS: Partial<Record<AbilityId, bigint>> = {
	'messages.send': Permissions.READ_MESSAGES | Permissions.SEND_MESSAGES,
	'reactions.*': Permissions.READ_MESSAGES | Permissions.ADD_REACTIONS,
	'threads.manage': Permissions.READ_MESSAGES | Permissions.SEND_MESSAGES,
	'messages.read': Permissions.READ_MESSAGES,
	'messages.moderate': Permissions.READ_MESSAGES | Permissions.MANAGE_MESSAGES
};

/**
 * Keys that may act for someone on this site: of bots, and of people's own
 * devices. All of it is hosted here, and nothing is asked of other sites.
 * https://docs.slyng.gg/specs/key-trees
 */
@Injectable()
export class GrantsService implements OnModuleInit, OnModuleDestroy {
	private readonly logger = new Logger(GrantsService.name);
	/** A grant that just ended, for whoever has something open because of it. */
	readonly ended = new Subject<KeyGrantRow>();
	private readonly listening: Subscription[] = [];
	/** Actions that were stored, or are in the same transaction as their change. */
	private readonly stored = new WeakSet<Accepted>();

	constructor(
		private readonly config: ConfigService,
		private readonly grants: KeyGrantRepository,
		private readonly revocations: KeyRevocationRepository,
		private readonly nonces: UsedNonceRepository,
		private readonly actions: SignedActionRepository,
		private readonly connections: ConnectionsService,
		private readonly delegatedKeys: DelegatedKeyRepository,
		private readonly sessions: PlatformSessionRepository,
		private readonly bots: BotRepository,
		private readonly servers: ServerRepository,
		private readonly platform: PlatformService,
		private readonly rootKeys: RootKeyService,
		private readonly siteKey: SiteKeyService,
		private readonly instance: InstanceConfigService,
		private readonly access: MemberAccessService,
		private readonly roles: RoleService,
		private readonly auth: AuthService,
		private readonly upgrades: IdentityUpgradeService,
		private readonly audit: IdpAuditService,
		private readonly gateway: ChatGateway
	) {}

	onModuleInit(): void {
		const quietly = (work: Promise<void>) =>
			void work.catch((err) => this.logger.error(`Grants not ended: ${describeError(err)}`));
		this.listening.push(
			this.auth.signedOut.subscribe((who) =>
				quietly('did' in who ? this.endOrphans(who.did) : this.endSession(who.session_id))
			),
			this.gateway.leftServer.subscribe(({ server_id, user_id }) =>
				quietly(this.endForServer(server_id, user_id))
			),
			this.platform.revoked.subscribe((key) => quietly(this.endBelow(key))),
			this.upgrades.moved.subscribe(({ to }) => quietly(this.afterMove(to)))
		);
	}
	onModuleDestroy(): void {
		this.listening.forEach((one) => one.unsubscribe());
	}

	// ── Giving ──────────────────────────────────────────────────────────

	/** From what the person chose, never from what the bot asked for. */
	async createBotGrant(input: {
		did: string;
		bot_did: string;
		/** Made by the bot, for this grant alone. */
		key: string;
		abilities: AbilityId[];
		/** `null` is every server where both are. */
		servers: string[] | null;
		/** `null` is until it is ended. */
		days: number | null;
	}): Promise<Signed<Grant>> {
		const { did, bot_did, key } = input;
		const abilities = [...new Set(input.abilities)];
		const servers = input.servers && [...new Set(input.servers)];
		if (!abilities.length || !abilities.every(isAbility)) {
			throw new BadRequestException('Choose at least one thing it may do');
		}
		if (servers && !servers.length) throw new BadRequestException('Choose at least one server');
		if (input.days !== null && !(input.days >= 1 && input.days <= 90)) {
			throw new BadRequestException('It can last for 1 to 90 days, or until you end it');
		}
		if (!(await this.bots.findOne({ did: bot_did }))) throw new NotFoundException('Bot not found');
		if (await this.bots.findOne({ did })) {
			throw new BadRequestException('Bots cannot let others act for them');
		}
		if (!(await this.instance.botsMayActForMembers())) throw new GrantError('server_not_allowed');
		for (const id of servers ?? []) {
			const both = await Promise.all([did, bot_did].map((who) => this.access.isAllowed(who, id)));
			if (!both.every(Boolean)) {
				throw new BadRequestException('You and the bot both have to be in that server');
			}
		}
		const now = new Date();
		const row = await this.createBelowSite(did, {
			key,
			holder: { kind: 'bot', id: bot_did },
			abilities,
			servers,
			now,
			expires_at: input.days === null ? null : new Date(now.getTime() + input.days * DAY_MS),
			more: { holder_kind: 'bot', bot_did }
		});
		await this.connections.connect({
			did,
			bot_did,
			kind: 'bot',
			identity: 'site',
			needs_grant: true
		});
		void this.audit.record({
			actorDid: did,
			action: 'grant_create',
			targetKind: 'identity',
			targetId: bot_did,
			metadata: { grant: row.grant_id, abilities, servers, expires_at: row.statement.expires_at }
		});
		return row.statement;
	}

	/** Until they sign out. The key was made on the device and can't leave it. */
	async createDeviceGrant(input: {
		did: string;
		session_id: string;
		key: string;
		name: string;
	}): Promise<Signed<Grant>> {
		const { did, key, name } = input;
		const session_hash = hashToken(input.session_id);
		const before = await this.grants.findLive({ did, session_hash });
		const row = await this.createBelowSite(did, {
			key,
			// Others can see this, so it says nothing about the device.
			holder: { kind: 'device', id: randomText() },
			abilities: ['*'],
			servers: null,
			now: new Date(),
			expires_at: null,
			more: { holder_kind: 'device', name, session_hash }
		});
		await this.end(before, { reason: 'replaced' });
		this.changed(did);
		void this.audit.record({
			actorDid: did,
			action: 'grant_create',
			targetKind: 'device',
			targetId: row.grant_id
		});
		return row.statement;
	}

	/**
	 * The bot's own key, for what it does as itself. Whoever calls this has checked
	 * that the bot holds the key, and ended the one before if there was one.
	 */
	async createBotKey(bot_did: string, key: string, made_by?: string): Promise<Signed<Grant>> {
		if (!(await this.bots.findOne({ did: bot_did }))) throw new NotFoundException('Bot not found');
		if (await this.ownKeyOf(bot_did)) throw new ConflictException('This bot has a key already');
		const [issuer] = await this.siteKey.publicKeys();
		const now = new Date();
		const statement = this.statement(bot_did, issuer, null, {
			key,
			holder: { kind: 'bot', id: bot_did },
			abilities: ['*'],
			servers: null,
			now,
			expires_at: null
		});
		const row = await this.store(await this.siteKey.sign(statement), {
			did: bot_did,
			bot_did,
			holder_kind: 'bot',
			...(made_by && { made_by })
		});
		return row.statement;
	}

	/** The key a bot uses as itself, if it has registered one. */
	async ownKeyOf(bot_did: string): Promise<KeyGrantRow | null> {
		return (await this.grants.findLive({ did: bot_did, bot_did }))[0] ?? null;
	}

	/** What someone lets this bot do right now. */
	grantsFor(did: string, bot_did: string): Promise<KeyGrantRow[]> {
		return this.grants.findLive({ did, bot_did });
	}

	/** Someone's devices that can sign for them. */
	async devicesOf(did: string): Promise<KeyGrantRow[]> {
		await this.endOrphans(did);
		return this.grants.findLive({ did, holder_kind: 'device' });
	}

	private async createBelowSite(
		did: string,
		{ more, ...input }: NewGrant & { more: Partial<KeyGrantRow> }
	): Promise<KeyGrantRow> {
		const approved = await this.approvalFor(did);
		if (!approved) {
			throw new ConflictException({
				statusCode: 409,
				code: 'no_site_key',
				message:
					'This only works for accounts that live on this site. If yours does, sign out and in again.'
			});
		}
		const { key, approval } = approved;
		const statement = this.statement(did, key, approvalId(approval), input);
		return this.store(await this.platform.signStatement(key, statement), { did, ...more });
	}

	private statement(
		did: string,
		issuer: string,
		parent: string | null,
		{ key, holder, abilities, servers, now, expires_at }: NewGrant
	): Grant {
		if (!PublicKeySchema.safeParse(key).success) throw new BadRequestException('Not a public key');
		return {
			type: 'syr.grant/0.1',
			did,
			issuer,
			parent,
			key,
			holder,
			host: this.siteKey.origin,
			sites: [this.siteKey.origin],
			...(servers && { servers }),
			abilities,
			depth: 0,
			issued_at: now.toISOString(),
			expires_at: expires_at && expires_at.toISOString(),
			nonce: randomText()
		};
	}

	/** Whether nobody has used it for anything here. */
	async isNewKey(key: string): Promise<boolean> {
		return (
			!(await this.grants.findOne({ key })) &&
			!(await this.delegatedKeys.findByPublicKey(key)) &&
			!(await this.siteKey.publicKeys()).includes(key)
		);
	}

	private async store(statement: Signed<Grant>, more: Partial<KeyGrantRow>): Promise<KeyGrantRow> {
		const used = () => new ConflictException('This key was used before. Make a new one.');
		if (!(await this.isNewKey(statement.key))) throw used();
		try {
			return await this.grants.create({
				...more,
				grant_id: idOf(statement),
				key: statement.key,
				statement,
				created_at: new Date(statement.issued_at),
				...(statement.expires_at && { expires_at: new Date(statement.expires_at) })
			});
		} catch (err) {
			// There is an index for it, also for keys of grants that ended.
			if (describeError(err).includes('already contains')) throw used();
			throw err;
		}
	}

	// ── Ending ──────────────────────────────────────────────────────────

	/** One grant, by the person it is from. Also one of their devices. */
	async endOne(
		did: string,
		grantId: string,
		options: EndOptions = { reason: 'removed' }
	): Promise<void> {
		const [row] = await this.grants.findLive({ did, grant_id: grantId });
		if (!row) throw new NotFoundException('That has ended already');
		await this.end([row], options);
	}

	/** Signs a device out, and ends its key with that. It would only make a new one otherwise. */
	async endDevice(did: string, grantId: string): Promise<void> {
		const [row] = await this.grants.findLive({ did, grant_id: grantId, holder_kind: 'device' });
		if (!row) throw new NotFoundException('That device is signed out already');
		const sessions = (await this.sessions.findMany({ did })).map((s) => String(s.id.id));
		const its = sessions.find((id) => hashToken(id) === row.session_hash);
		if (its) await this.auth.deleteSession(its);
		await this.end([row], { reason: 'removed' });
		if (its) {
			const others = sessions.filter((id) => id !== its);
			this.gateway.endSessions(did, 'This device was signed out.', ...others);
		}
	}

	/** All that people gave a bot. With `did` only what that person gave it, without its own key. */
	async endForBot(
		bot_did: string,
		{ did, ...options }: Partial<EndOptions> & { did?: string } = {}
	): Promise<void> {
		const rows = await this.grants.findLive({ bot_did, ...(did && { did }) });
		await this.end(rows, { reason: 'removed', ...options });
	}

	/** A bot or website is removed from the list, and can do nothing anymore once this is done. */
	async removeConnection(did: string, id: string): Promise<void> {
		const row = await this.connections.own(did, id);
		// First, so that if it fails the person still sees it and can try again.
		if (row.kind === 'bot') await this.endForBot(row.bot_did, { did });
		await this.connections.remove(row);
	}

	/** A bot left this server, or it was deleted: the grants that only cover that one end. */
	async endForServer(serverId: string, bot_did?: string): Promise<void> {
		const rows = await this.grants.findLive({ holder_kind: 'bot', ...(bot_did && { bot_did }) });
		await this.end(
			rows.filter(({ statement: { servers } }) => servers?.every((id) => id === serverId)),
			{ reason: 'bot_removed' }
		);
	}

	/** Before an account, of a person or a bot, is deleted. Bots and people are told. */
	async endAll(did: string): Promise<void> {
		await this.end(await this.grants.findLive({ did }), { reason: 'account_deleted' });
		await this.end(await this.grants.findLive({ bot_did: did }), { reason: 'bot_deleted' });
		await this.connections.dropAll(did);
	}

	/** The site's key for someone was revoked, and everything it signed goes with it. */
	private async endBelow({ did, public_key }: { did: string; public_key: string }): Promise<void> {
		const rows = await this.grants.findLive({ did });
		await this.end(
			rows.filter((row) => row.statement.issuer === public_key),
			{ reason: 'removed' }
		);
	}

	private async endSession(sessionId: string): Promise<void> {
		const rows = await this.grants.findLive({ session_hash: hashToken(sessionId) });
		await this.end(rows, { reason: 'signed_out' });
	}

	/** Devices whose session is gone, however that happened. */
	private async endOrphans(did: string): Promise<void> {
		const devices = await this.grants.findLive({ did, holder_kind: 'device' });
		if (!devices.length) return;
		const sessions = await this.sessions.findMany({ did });
		const open = new Set(sessions.map((s) => hashToken(String(s.id.id))));
		await this.end(
			devices.filter((row) => !open.has(row.session_hash ?? '')),
			{ reason: 'signed_out' }
		);
	}

	/** The database ended them together with the move. This tells everyone, and signs that it's so. */
	private async afterMove(did: string): Promise<void> {
		for (const row of await this.grants.findMoved(did)) {
			await this.afterEnd(row, new Date(row.ended_at ?? Date.now()), { reason: 'moved' });
		}
	}

	private async end(rows: KeyGrantRow[], options: EndOptions): Promise<void> {
		if (!rows.length) return;
		const now = new Date();
		// First in the database, which is what counts. What follows may fail.
		const ended = await this.grants.end(
			rows.map((row) => row.grant_id),
			options.reason,
			now
		);
		for (const row of ended) await this.afterEnd(row, now, options);
	}

	/** Its time was up. It stays as it is, as what it allowed until then still holds. */
	async ranOut(row: KeyGrantRow): Promise<void> {
		await this.announceEnd(row, 'grant_expired');
		void this.audit.record({
			actorDid: row.did,
			action: 'grant_end',
			targetKind: 'identity',
			targetId: row.bot_did,
			metadata: { grant: row.grant_id, reason: 'expired' }
		});
	}

	private async announceEnd(
		row: KeyGrantRow,
		code: 'grant_revoked' | 'grant_expired'
	): Promise<void> {
		const { did, bot_did, grant_id } = row;
		if (bot_did) {
			const news: GrantUpdate = { state: 'ended', grant_id, code };
			this.gateway.emitToUser(bot_did, { op: WsOp.GRANT_UPDATE, d: news });
			if (!(await this.grants.findLive({ did, bot_did })).length) {
				await this.connections.dropEmpty(did, bot_did);
			}
		}
		this.changed(did);
		this.ended.next(row);
	}

	private async afterEnd(row: KeyGrantRow, now: Date, options: EndOptions): Promise<void> {
		const { did, bot_did, grant_id } = row;
		await this.signRevocation(row, now, options).catch((err) =>
			this.logger.warn(`Grant ended without a signature: ${describeError(err)}`)
		);
		await this.announceEnd(row, 'grant_revoked');
		void this.audit.record({
			actorDid: did,
			action: 'grant_end',
			targetKind: bot_did ? 'identity' : 'device',
			targetId: bot_did ?? grant_id,
			metadata: { grant: grant_id, reason: options.reason, compromised: !!options.compromised }
		});
	}

	private async signRevocation(
		{ did, grant_id, statement }: KeyGrantRow,
		now: Date,
		{ compromised }: EndOptions
	): Promise<void> {
		const since = compromised?.since && new Date(Math.min(+compromised.since, +now));
		const revocation: Revocation = {
			type: 'syr.revocation/0.1',
			did: statement.did,
			grant: grant_id,
			issuer: statement.issuer,
			mode: compromised ? 'compromised' : 'ended',
			revoked_at: now.toISOString(),
			...(since && { since: since.toISOString() })
		};
		const [siteKey] = await this.siteKey.publicKeys();
		const signed =
			statement.issuer === siteKey
				? await this.siteKey.sign(revocation)
				: await this.platform.signStatement(statement.issuer, revocation);
		await this.revocations.create({ did, grant_id, statement: signed, created_at: now });
	}

	// ── Using ───────────────────────────────────────────────────────────

	/**
	 * Checks an action that is arriving right now, all of it, and uses up its nonce.
	 * Throws a `GrantError` if anything is wrong. Whoever calls this still does what
	 * every request goes through, such as the guards, with the person as the actor.
	 */
	async accept(call: unknown, caller: Caller, doing: Doing): Promise<Accepted> {
		const parsed = SignedCallSchema.safeParse(call);
		if (!parsed.success) throw new GrantError('action_invalid', 'bad_format');
		const { action, salt } = parsed.data;
		if (action.site !== this.siteKey.origin) throw new GrantError('grant_wrong_site');

		const row = await this.grants.findOne({ grant_id: action.grant });
		// Somebody else's grant is none of their business, so it's as if there were none.
		if (!row || !isHeldBy(row, caller)) throw new GrantError('grant_not_found');
		if (row.ended_at) throw new GrantError('grant_revoked');
		const evidence = await this.evidence(action, row);
		if (!evidence) throw new GrantError('grant_revoked');
		const result = verify(evidence);
		// A bot's own key ends at this site, which is all there is to check.
		const ownKey = row.holder_kind === 'bot' && row.did === row.bot_did;
		const good = ownKey ? result.result === 'verified_up_to' : result.result === 'verified';
		if (!good) throw problemWith(result);

		if (
			action.action !== doing.action ||
			canonicalize(action.target) !== canonicalize(doing.target)
		) {
			throw new GrantError('action_invalid', 'wrong_request');
		}
		const hash = doing.body && salt ? hashBody(doing.body, salt) : null;
		if (action.body_hash !== hash || (doing.body && !salt)) {
			throw new GrantError('action_invalid', 'wrong_body');
		}
		if (row.bot_did && !ownKey) await this.assertAllowed(row.did, row.bot_did, doing);

		const used = new Date(Date.now() + NONCE_MS);
		if (!(await this.nonces.use(action.key, action.nonce, used))) {
			throw new GrantError('action_repeated');
		}
		await this.grants.touch(row.grant_id);
		return {
			action,
			action_id: idOf(action),
			did: row.did,
			...(row.bot_did && { bot_did: row.bot_did }),
			holder_kind: row.holder_kind,
			salt,
			...(row.statement.servers && { servers: row.statement.servers })
		};
	}

	/**
	 * For a person whose device has no key: the site signs with its key for them.
	 * Null if it has none, as for people whose account is on another site.
	 */
	async signFor(did: string, doing: Omit<Doing, 'permission'>): Promise<Accepted | null> {
		const approved = await this.approvalFor(did);
		if (!approved) return null;
		const salt = doing.body && randomText();
		const statement: Action = {
			type: 'syr.action/0.1',
			did,
			key: approved.key,
			grant: approvalId(approved.approval),
			site: this.siteKey.origin,
			action: doing.action,
			target: doing.target,
			body_hash: doing.body && salt ? hashBody(doing.body, salt) : null,
			issued_at: new Date().toISOString(),
			nonce: randomText()
		};
		const action = await this.platform.signStatement(approved.key, statement);
		return {
			action,
			action_id: idOf(action),
			did,
			holder_kind: 'site',
			salt,
			approval: approved.approval
		};
	}

	/** For something that isn't one change in the database. Otherwise use `alongside`. */
	async record(accepted: Accepted, subject?: string): Promise<SignedActionRow> {
		return this.actions.create(await this.withReceipt(accepted, subject));
	}

	/** The same, unless whoever made the change has stored it already. */
	async recordOnce(accepted: Accepted, subject?: string): Promise<void> {
		if (!this.stored.has(accepted)) await this.record(accepted, subject);
	}

	/** The action and its receipt, to be stored in one go with the change itself. */
	async alongside(
		accepted: Accepted | null | undefined,
		/** The record it makes or changes, such as `message:abc`. */
		subject?: string
	): Promise<Write[]> {
		if (!accepted) return [];
		return [{ create: 'signed_action', data: await this.withReceipt(accepted, subject) }];
	}

	private async withReceipt(
		accepted: Accepted,
		subject?: string
	): Promise<Omit<SignedActionRow, 'id'>> {
		const { action, action_id, did, bot_did, holder_kind, salt, approval } = accepted;
		const now = new Date();
		const receipt: Signed<Receipt> = await this.siteKey.signStatement({
			type: 'syr.receipt/0.1' as const,
			action: action_id,
			received_at: now.toISOString()
		});
		this.stored.add(accepted);
		return {
			action_id,
			did,
			holder_kind,
			grant_id: action.grant,
			statement: action,
			receipt,
			created_at: now,
			...(bot_did && { bot_did }),
			...(subject && { subject }),
			...(salt && { salt }),
			...(approval && { approval })
		};
	}

	/** Forget what makes it possible to check a text against its hash. For deleted content. */
	forgetSalts(subject: string, except?: string): Promise<void> {
		return this.actions.forgetSalts(subject, except);
	}

	/** Who did this and whether it holds up today. For "Who signed this". */
	async explain(actionId: string): Promise<{
		result: Result;
		evidence: Evidence;
		action: SignedActionRow;
		grant: KeyGrantRow | null;
	} | null> {
		const row = await this.actions.findOne({ action_id: actionId });
		if (!row) return null;
		const grant =
			row.holder_kind === 'site' ? null : await this.grants.findOne({ grant_id: row.grant_id });
		const evidence = await this.evidence(row.statement, grant, row);
		if (!evidence || (row.holder_kind !== 'site' && !grant)) return null;
		return { result: verify(evidence), evidence, action: row, grant };
	}

	/**
	 * What a bot can really do: the smallest of its grant, what the person may do at
	 * this moment, and what the server allows. `accept` has asked this already.
	 */
	async assertAllowed(
		did: string,
		bot_did: string,
		{ action, target, permission }: Pick<Doing, 'action' | 'target' | 'permission'>
	): Promise<void> {
		const refuse = (code: GrantErrorCode, reason?: string) => new GrantError(code, reason);
		const ability = Object.keys(NEEDS).find((id) => covers(id, action)) as AbilityId | undefined;
		if (!(await this.instance.botsMayActForMembers())) throw refuse('server_not_allowed');
		if (!isInServers(action) && !target.server && !permission) return;

		const { server, channel } = target;
		if (!server) throw refuse('ability_missing', 'only_in_servers');
		const found = await this.servers.findById(server);
		if (!found || found.bots_for_members === false) throw refuse('server_not_allowed');
		if (!(await this.access.isAllowed(bot_did, server))) throw refuse('server_not_allowed');
		if (!(await this.access.isAllowed(did, server))) throw refuse('person_not_allowed');
		if (channel && (await this.access.resolveServerId(channel)) !== server) {
			throw refuse('action_invalid', 'wrong_server');
		}
		// Abilities outside servers need nothing more, even if they name one.
		const needs = (ability && NEEDS[ability]) ?? (isInServers(action) ? null : 0n);
		if (needs === null && !permission) throw refuse('person_not_allowed', 'no_permission_named');
		const wanted = (needs ?? 0n) | (permission ? Permissions[permission] : 0n);
		const held = await this.roles.computePermissions(did, server, channel);
		if (!hasPermission(held, wanted)) throw refuse('person_not_allowed');
		if (ability === 'messages.read') {
			const readable = channel && (await this.access.canReadChannels(bot_did, [channel]));
			if (!readable || !readable.has(channel)) throw refuse('server_not_allowed');
		}
	}

	// ── What it is checked against ──────────────────────────────────────

	/** Null if the site's key behind it is gone, or ended and this is a new action. */
	private async evidence(
		action: Signed<Action>,
		grant: KeyGrantRow | null,
		stored?: SignedActionRow
	): Promise<Evidence | null> {
		const issuer = grant ? grant.statement.issuer : action.key;
		let approval = stored?.approval;
		if (!approval && grant?.statement.parent !== null) {
			const site = await this.delegatedKeys.findByPublicKey(issuer);
			if (!site || (!stored && !isLive(site))) return null;
			approval = asApproval(site);
		}
		const revocations = grant ? await this.revocations.findMany({ grant_id: grant.grant_id }) : [];
		return {
			action,
			grants: grant ? [plain(grant.statement)] : [],
			...(approval && { approval }),
			...rootsOf(action.did, await this.rootKeys.history(action.did)),
			revocations: revocations.map((r) => plain(r.statement)),
			...(stored && { receipt: plain(stored.receipt) }),
			site_keys: { [this.siteKey.origin]: await this.siteKey.publicKeys() },
			unreachable: [],
			now: new Date().toISOString()
		};
	}

	/** The site's key for someone, if it still stands under the root key they have now. */
	private async approvalFor(did: string): Promise<{ key: string; approval: Approval } | null> {
		const row = await this.platform.getActiveDelegation(did, this.here());
		if (!row) return null;
		const approval = asApproval(row);
		const { roots, approvedBy } = rootsOf(did, await this.rootKeys.history(did));
		const by = approvedBy?.(did, approval);
		if (!by || by !== roots?.[roots.length - 1].key) return null;
		return { key: row.public_key, approval };
	}

	@Interval(NONCE_MS)
	async forgetOldNonces(): Promise<void> {
		await this.nonces
			.forgetOld()
			.catch((err) => this.logger.warn(`Old nonces left: ${describeError(err)}`));
	}

	/** As approvals spell it, which isn't always an origin. */
	private here(): string {
		return this.config.get('PUBLIC_URL', 'http://localhost:5174').replace(/\/+$/, '');
	}

	private changed(did: string): void {
		this.gateway.emitToUser(did, { op: WsOp.CONNECTIONS_UPDATE, d: {} });
	}
}

interface NewGrant {
	key: string;
	holder: { kind: HolderKind; id: string };
	abilities: string[];
	servers: string[] | null;
	now: Date;
	expires_at: Date | null;
}

function isHeldBy(row: KeyGrantRow, caller: Caller): boolean {
	if ('bot_did' in caller) return row.holder_kind === 'bot' && row.bot_did === caller.bot_did;
	return (
		row.holder_kind === 'device' &&
		row.did === caller.did &&
		row.session_hash === hashToken(caller.session_id)
	);
}

const isLive = ({ revoked_at, expires_at }: DelegatedKeyRow) =>
	!revoked_at && !(expires_at && new Date(expires_at) <= new Date());

const asApproval = (row: DelegatedKeyRow): Approval => ({
	text: row.canonical_delegation,
	signature: row.signature,
	...(row.pq_signature && { pq_signature: row.pq_signature })
});

/** The database may leave out members that are null, and a signature covers those. */
const plain = <T extends object>(statement: T): T => JSON.parse(JSON.stringify(statement)) as T;
