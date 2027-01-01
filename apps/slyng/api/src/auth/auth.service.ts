import { BOT_TOKEN_PREFIX, stringToRecordId, TOKEN_PREFIXES } from '@slyng/types';
import { hashToken } from '../common/access-token';
import { describeError } from '../common/describe-error';
import { fetchChecked, privateHostsAllowed, publicOnly } from '../common/public-host';
import { isOff } from '../bot-access/bot-access.service';
import { BotRepository, BotTokenRepository } from '../integration/integration.repository';
import { IdentityAliasRepository } from '../idp/identity-alias.repository';
import { HttpException, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { isValidSyrDid } from '@slyng/idp-crypto';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { DbService } from '../db/db.service';
import { Subject } from 'rxjs';
import { RecordId } from 'surrealdb';
import { checkApproval, continues, holdsDelegate, type IdentityProof } from './identity-proof';
import { UserRepository, PlatformSessionRepository } from './user.repository';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const STATE_REPLAY_TTL_MS = 11 * 60 * 1000; // slightly larger than TTL
const BRIDGE_TTL_MS = 2 * 60 * 1000; // 2 minutes — one-shot OAuth handoff

@Injectable()
export class AuthService implements OnApplicationBootstrap {
	private readonly logger = new Logger(AuthService.name);

	constructor(
		private readonly db: DbService,
		private readonly config: ConfigService,
		private readonly users: UserRepository,
		private readonly sessions: PlatformSessionRepository,
		private readonly botTokens: BotTokenRepository,
		private readonly aliases: IdentityAliasRepository,
		private readonly bots: BotRepository
	) {}

	getPlatformOrigin(): string {
		return this.config.get('PUBLIC_URL', 'http://localhost:5174');
	}

	getCallbackUrl(): string {
		return `${this.getPlatformOrigin()}/api/auth/callback`;
	}

	isProduction(): boolean {
		return this.config.get('NODE_ENV', 'development') === 'production';
	}

	// In-memory single-use guard for OAuth state tokens. Cleared periodically.
	private readonly seenStates = new Map<string, number>();

	private getStateSecret(): string {
		// SLYNG_STATE_SECRET is the stable HMAC key. Fall back to the
		// session secret or a process-lifetime random — the fallback breaks
		// state validation across restarts but keeps dev usable.
		let secret = this.config.get<string>('SLYNG_STATE_SECRET');
		if (secret) return secret;
		secret = this.config.get<string>('SLYNG_SESSION_SECRET');
		if (secret) return secret;
		if (!this._fallbackSecret) {
			this._fallbackSecret = randomBytes(32).toString('hex');
			this.logger.warn(
				'No SLYNG_STATE_SECRET / SLYNG_SESSION_SECRET set; using a process-lifetime fallback. OAuth state validation will reset on every restart.'
			);
		}
		return this._fallbackSecret;
	}
	private _fallbackSecret?: string;

	/**
	 * Issue a self-contained OAuth state token.
	 * Format: `<base64url(payload)>.<hmac>` where payload is JSON
	 * `{ r: random, t: timestamp, inst, redirect? }`.
	 *
	 * Carrying the dynamic data inside the state lets the callback URL
	 * stay static (no query params), which is critical: many OAuth
	 * servers (syr.is included) byte-compare the callback_url between
	 * consent and token-exchange, and any URL-encoding wobble in
	 * embedded query params triggers a "callback mismatch" error.
	 */
	issueOAuthState(payload: { inst: string; redirect?: string }): string {
		const body = {
			r: randomBytes(18).toString('base64url'),
			t: Date.now(),
			inst: payload.inst,
			...(payload.redirect ? { redirect: payload.redirect } : {})
		};
		const encoded = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
		const sig = createHmac('sha256', this.getStateSecret()).update(encoded).digest('base64url');
		return `${encoded}.${sig}`;
	}

	/**
	 * Validate and decode a state token. Returns the recovered payload
	 * on first successful validation; subsequent presentations of the
	 * same token within the replay window return null.
	 */
	verifyOAuthState(token: string): { inst: string; redirect?: string } | null {
		if (!token) return null;
		const parts = token.split('.');
		if (parts.length !== 2) return null;
		const [encoded, sig] = parts;
		const expected = createHmac('sha256', this.getStateSecret())
			.update(encoded)
			.digest('base64url');
		const a = Buffer.from(sig, 'base64url');
		const b = Buffer.from(expected, 'base64url');
		if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

		let payload: { r: string; t: number; inst: string; redirect?: string };
		try {
			payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
		} catch {
			return null;
		}
		if (!payload?.t || !payload?.inst || typeof payload.inst !== 'string') return null;
		if (Date.now() - payload.t > STATE_TTL_MS) return null;

		this.cleanSeenStates();
		if (this.seenStates.has(token)) return null;
		this.seenStates.set(token, Date.now());
		return { inst: payload.inst, redirect: payload.redirect };
	}

	private cleanSeenStates(): void {
		const cutoff = Date.now() - STATE_REPLAY_TTL_MS;
		for (const [k, v] of this.seenStates) {
			if (v < cutoff) this.seenStates.delete(k);
		}
	}

	/**
	 * One-shot OAuth bridge tokens — issued at callback time when the
	 * redirect target is a custom scheme (e.g. `slyng://`) so the
	 * native app can swap the bridge token for the real session id
	 * without depending on cross-site cookies. The token is single-use
	 * and expires after 2 minutes.
	 */
	private readonly bridgeTokens = new Map<string, { sessionId: string; createdAt: number }>();

	issueBridgeToken(sessionId: string): string {
		this.cleanBridgeTokens();
		const token = randomBytes(24).toString('base64url');
		this.bridgeTokens.set(token, { sessionId, createdAt: Date.now() });
		return token;
	}

	consumeBridgeToken(token: string): string | null {
		this.cleanBridgeTokens();
		const entry = this.bridgeTokens.get(token);
		if (!entry) return null;
		this.bridgeTokens.delete(token);
		if (Date.now() - entry.createdAt > BRIDGE_TTL_MS) return null;
		return entry.sessionId;
	}

	private cleanBridgeTokens(): void {
		const cutoff = Date.now() - BRIDGE_TTL_MS;
		for (const [k, v] of this.bridgeTokens) {
			if (v.createdAt < cutoff) this.bridgeTokens.delete(k);
		}
	}

	/** Anyone can name a site to sign in with, so it can't be a private address. */
	private fetchSite(url: string, init: RequestInit): Promise<Response> {
		return fetchChecked(new URL(url), init, publicOnly(privateHostsAllowed(this.config)));
	}

	async fetchInstanceManifest(instanceUrl: string) {
		const base = instanceUrl.replace(/\/+$/, '');
		const response = await this.fetchSite(`${base}/.well-known/syr`, {
			headers: { Accept: 'application/json' },
			signal: AbortSignal.timeout(5000)
		});
		if (!response.ok) return null;
		return response.json() as Promise<{
			platform?: {
				consent: string;
				token: string;
				sign: string;
				challenge: string;
				delegations: string;
				revoke: string;
			};
			[key: string]: unknown;
		}>;
	}

	async getConsentUrl(
		instanceUrl: string,
		params: {
			platform_origin: string;
			platform_name: string;
			callback_url: string;
			scopes: string;
			state: string;
		}
	): Promise<string> {
		const manifest = await this.fetchInstanceManifest(instanceUrl);
		if (!manifest?.platform) throw new Error('Instance does not support platform delegation');

		const url = new URL(manifest.platform.consent);
		url.searchParams.set('platform_origin', params.platform_origin);
		url.searchParams.set('platform_name', params.platform_name);
		url.searchParams.set('callback_url', params.callback_url);
		url.searchParams.set('scopes', params.scopes);
		url.searchParams.set('state', params.state);
		return url.toString();
	}

	async exchangePlatformCode(
		instanceUrl: string,
		code: string,
		delegationId: string,
		callbackUrl: string,
		platformOrigin: string
	) {
		const manifest = await this.fetchInstanceManifest(instanceUrl);
		if (!manifest?.platform) throw new Error('Instance does not support platform delegation');

		this.logger.debug(`Exchanging code at ${manifest.platform.token}`);

		const response = await this.fetchSite(manifest.platform.token, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				code,
				delegation_id: delegationId,
				callback_url: callbackUrl,
				platform_origin: platformOrigin
			})
		});

		if (!response.ok) {
			const error = await response.json().catch(() => ({}));
			const msg = `Token exchange failed: ${response.status} ${error.error_description || ''}`;
			this.logger.error(msg);
			throw new Error(msg);
		}

		return response.json() as Promise<{
			access_token: string;
			token_type: string;
			expires_in: number;
			did: string;
			delegate_public_key: string;
			scopes: string[];
			proof?: IdentityProof;
		}>;
	}

	/** People whose sessions here just ended. The gateway hangs up on them. */
	readonly sessionsEnded = new Subject<string>();

	/** Sign-outs: one session, or all of someone's except some. */
	readonly signedOut = new Subject<{ session_id: string } | { did: string }>();

	/** Sessions from other servers that began before those had to prove who it is. */
	async onApplicationBootstrap(): Promise<void> {
		await this.db.getDb().query(
			`DELETE platform_session WHERE checked IS NONE
				AND !string::starts_with(syr_instance_url ?? '', $here)`,
			{ here: new URL(this.getPlatformOrigin()).origin }
		);
	}

	/** False if a root key we know of was replaced differently, or isn't there. */
	async isCurrent(did: string, history: string[]): Promise<boolean> {
		const [[known], stored] = await this.db
			.getDb()
			.query<[{ root_history?: string[] }[], string[]]>(
				`SELECT root_history FROM user WHERE did = $did;
				 SELECT VALUE new_root FROM (SELECT new_root, seq FROM identity_rotation WHERE did = $did ORDER BY seq)`,
				{ did }
			);
		return continues(known?.root_history ?? [], history) && continues(stored, history);
	}

	/**
	 * Is this sign-in really by `tokens.did`? The home server is anyone's to run,
	 * so its word isn't enough. Servers from before proofs existed are believed
	 * only about people we already know from there, or don't know at all.
	 */
	async checkIdentity(
		tokens: {
			did: string;
			delegate_public_key: string;
			access_token: string;
			proof?: IdentityProof;
		},
		instanceUrl: string
	): Promise<{ root_history?: string[] }> {
		const { did, delegate_public_key: delegate, proof } = tokens;
		if (!isValidSyrDid(did)) throw new HttpException('That server sent an invalid ID', 403);
		if (this.aliases.current(did) !== did) {
			throw new HttpException(
				'This account has a new ID on this server. Sign in here with your password.',
				403
			);
		}
		const [[known], [local]] = await this.db
			.getDb()
			.query<[{ syr_instance_url?: string; root_history?: string[] }[], { id: RecordId }[]]>(
				`SELECT syr_instance_url, root_history FROM user WHERE did = $did;
			 SELECT id FROM identity WHERE did = $did`,
				{ did }
			);
		if (!proof) {
			const home = known?.syr_instance_url;
			const sameHome = home && new URL(home).origin === new URL(instanceUrl).origin;
			if (local || known?.root_history || (known && !sameHome)) {
				this.logger.warn(`Sign-in as ${did.slice(0, 24)}… from ${instanceUrl} had no proof`);
				throw new HttpException(
					"That server can't prove this account is yours. Sign in with the server you used before, or ask whoever runs it to update it.",
					403
				);
			}
			return {};
		}
		try {
			const history = await checkApproval(did, delegate, this.getPlatformOrigin(), proof);
			if (!(await this.isCurrent(did, history))) throw new Error('its key was replaced since');
			const manifest = await this.fetchInstanceManifest(instanceUrl);
			const challenge = `slyng-sign-in:${randomBytes(32).toString('hex')}`;
			const reply = await this.fetchSite(manifest!.platform!.challenge, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Authorization: `Bearer ${tokens.access_token}`
				},
				body: JSON.stringify({ did, platform_origin: this.getPlatformOrigin(), challenge }),
				signal: AbortSignal.timeout(5000)
			});
			if (!reply.ok) throw new Error(`the challenge got ${reply.status}`);
			const { signature } = (await reply.json()) as { signature: string };
			if (!(await holdsDelegate(delegate, challenge, signature))) {
				throw new Error('the challenge has a wrong signature');
			}
			// Until now it was somebody's word, and it may have been somebody else's.
			if (known && !known.root_history && !local) {
				await this.deleteSessionsFor(did);
				this.sessionsEnded.next(did);
			}
			return { root_history: history };
		} catch (err) {
			this.logger.warn(
				`Sign-in as ${did.slice(0, 24)}… from ${instanceUrl} refused: ${(err as Error).message}`
			);
			throw new HttpException("That server couldn't prove this account is yours", 403);
		}
	}

	/**
	 * Record identity-only mapping. Profile data (username, avatar, bio) is NOT
	 * stored — clients resolve profiles directly from the user's syr instance.
	 */
	async upsertUser(
		tokens: { did: string; delegate_public_key: string },
		syrInstanceUrl: string,
		{ root_history }: { root_history?: string[] } = {}
	) {
		const surreal = this.db.getDb();
		await surreal.query(
			`UPSERT user SET
				root_history = $root_history ?? root_history,
				did = $did,
				syr_instance_url = $syr_instance_url,
				delegate_public_key = $delegate_public_key,
				is_online = true,
				last_seen_at = time::now(),
				updated_at = time::now()
			WHERE did = $did`,
			{
				did: tokens.did,
				root_history,
				syr_instance_url: syrInstanceUrl,
				delegate_public_key: tokens.delegate_public_key
			}
		);
		this.logger.log(`Identity recorded: ${tokens.did.slice(0, 20)}...`);
	}

	async createSession(
		tokens: { did: string; access_token: string; delegate_public_key: string; expires_in: number },
		syrInstanceUrl: string
	): Promise<string> {
		const surreal = this.db.getDb();
		const sessionId = crypto.randomUUID();
		const tokenExpiresAt = new Date(Date.now() + tokens.expires_in * 1000);

		await surreal.query(
			`CREATE platform_session SET
				id = $session_id,
				user_id = $did,
				platform_token = $platform_token,
				delegate_public_key = $delegate_public_key,
				did = $did,
				token_expires_at = $token_expires_at,
				syr_instance_url = $syr_instance_url,
				checked = true,
				created_at = time::now(),
				updated_at = time::now()`,
			{
				session_id: sessionId,
				did: tokens.did,
				platform_token: tokens.access_token,
				delegate_public_key: tokens.delegate_public_key,
				token_expires_at: tokenExpiresAt.toISOString(),
				syr_instance_url: syrInstanceUrl
			}
		);

		this.logger.log(`Session created: ${sessionId.slice(0, 8)}...`);
		return sessionId;
	}

	async deleteSession(sessionId: string): Promise<void> {
		await this.sessions.delete(new RecordId('platform_session', sessionId));
		this.signedOut.next({ session_id: sessionId });
		this.logger.log(`Session deleted: ${sessionId.slice(0, 8)}...`);
	}

	async deleteSessionsFor(did: string, keep?: string): Promise<void> {
		await this.sessions.deleteFor(did, keep ? new RecordId('platform_session', keep) : undefined);
		this.signedOut.next({ did });
	}

	/** The bot behind `Bot <token>`, as sent in a header or to the WebSocket. */
	async findBot(credentials: string): Promise<{ did: string; token_id: string } | null> {
		if (!credentials.startsWith(BOT_TOKEN_PREFIX)) return null;
		const token = credentials.slice(BOT_TOKEN_PREFIX.length).trim();
		const row = await this.botTokens.findOne({ token_hash: hashToken(token) });
		if (!row || (row.ends_at && new Date(row.ends_at) <= new Date())) return null;
		// Only those can have an end date. Unlike a token, the row says for certain.
		if (token.startsWith(TOKEN_PREFIXES.sandbox)) {
			const bot = await this.bots.findOne({ did: row.bot_did });
			if (!bot || isOff(bot)) return null;
		}
		// Every request passes here, so note it down once a minute at most.
		if (Date.now() - new Date(row.last_used_at ?? 0).getTime() > 60_000) {
			await this.botTokens
				.merge(row.id, { last_used_at: new Date() })
				.catch((err) =>
					this.logger.warn(`Could not note a bot token's use: ${describeError(err)}`)
				);
		}
		return { did: row.bot_did, token_id: stringToRecordId.encode(row.id) };
	}

	async getSession(sessionId: string) {
		return this.sessions.findById(new RecordId('platform_session', sessionId)) as Promise<{
			user_id: string;
			did: string;
			delegate_public_key: string;
			platform_token: string;
			token_expires_at: string;
			syr_instance_url: string;
			created_at: Date;
		} | null>;
	}

	async getUserByDid(did: string): Promise<Record<string, unknown> | null> {
		return this.users.findOne({ did });
	}
}
