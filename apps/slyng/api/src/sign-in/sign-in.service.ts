import { HttpException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
	stringToRecordId,
	type PermissionAsk,
	type SignInAnswer,
	type SignInStep
} from '@slyng/types';
import { createHash } from 'node:crypto';
import type { AuthedUser } from '../auth/authed-request';
import { AuthService } from '../auth/auth.service';
import { UserRepository } from '../auth/user.repository';
import { hashToken, newToken } from '../common/access-token';
import { developing } from '../dashboard/dashboard-url';
import { RateLimit } from '../common/rate-limit';
import { ConnectionsService } from '../grants/connections.service';
import type { ConnectionRow } from '../grants/grants.repository';
import { BotAccessService, SANDBOX_ONLY } from '../bot-access/bot-access.service';
import { BotNewsService } from '../bot-access/bot-news.service';
import type { BotRow } from '../integration/integration.repository';
import { IdpPublicService } from '../idp/idp-public.service';
import { KvService } from '../idp/kv.service';
import { SiteKeyService } from '../idp/site-key.service';
import { ClaimsService, HomeAway, type Scope } from './claims.service';
import { OAuthError, type OAuthErrorCode } from './oauth-error';
import {
	backTo,
	pagePath,
	readRequest,
	readWebsite,
	showError,
	stateOf,
	type SignInRequest
} from './sign-in-request';
import { isLoopback, isOnTheirComputer, isRegistered, websiteProblem } from './website-url';
import { WebsiteService, type BotWithWebsite } from './website.service';

const CODE_MS = 60_000;
const TOKEN_SECONDS = 60 * 60;
const ID_TOKEN_SECONDS = 5 * 60;
/** A code is remembered for longer than a token from it can last, so that a second use is noticed. */
const REMEMBER_SECONDS = 2 * TOKEN_SECONDS;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Neither of these names the person: that is in the connection, which follows when they get a new ID. */
interface Code extends Record<string, unknown> {
	connection: string;
	client_id: string;
	redirect_uri: string;
	code_challenge: string;
	nonce: string;
	scope: Scope;
	auth_time: number;
	until: number;
}
interface Token extends Record<string, unknown> {
	connection: string;
	client_id: string;
	scope: Scope;
	/** The hash of the code it came from. It ends when that is used again. */
	code: string;
}

/** A website as it proved itself to be. */
export interface Client {
	client_id: string;
	bot: BotWithWebsite;
}
export type Fields = Record<string, unknown>;

/**
 * Sign in with Slyng, for the websites of bots.
 * https://docs.slyng.gg/specs/sign-in-with-slyng
 */
@Injectable()
export class SignInService {
	private readonly asks = new RateLimit(1, 20);

	constructor(
		private readonly config: ConfigService,
		private readonly websites: WebsiteService,
		private readonly claims: ClaimsService,
		private readonly connections: ConnectionsService,
		private readonly auth: AuthService,
		private readonly users: UserRepository,
		private readonly profiles: IdpPublicService,
		private readonly kv: KvService,
		private readonly siteKey: SiteKeyService,
		private readonly news: BotNewsService,
		private readonly botAccess: BotAccessService
	) {}

	discovery() {
		const issuer = this.siteKey.origin;
		return {
			issuer,
			authorization_endpoint: `${issuer}/oauth/authorize`,
			token_endpoint: `${issuer}/oauth/token`,
			userinfo_endpoint: `${issuer}/oauth/userinfo`,
			revocation_endpoint: `${issuer}/oauth/revoke`,
			jwks_uri: `${issuer}/oauth/jwks.json`,
			response_types_supported: ['code'],
			response_modes_supported: ['query'],
			grant_types_supported: ['authorization_code'],
			subject_types_supported: ['pairwise'],
			id_token_signing_alg_values_supported: ['EdDSA'],
			token_endpoint_auth_methods_supported: ['client_secret_basic', 'none'],
			revocation_endpoint_auth_methods_supported: ['client_secret_basic', 'none'],
			code_challenge_methods_supported: ['S256'],
			scopes_supported: ['openid', 'slyng.server', 'slyng.site'],
			claims_supported: ['sub', 'auth_time', 'nonce', 'slyng_server', 'slyng_did'],
			prompt_values_supported: ['none', 'consent'],
			request_uri_parameter_supported: false,
			backchannel_logout_supported: true,
			backchannel_logout_session_supported: false,
			authorization_response_iss_parameter_supported: true
		};
	}

	// ── For the person's browser ────────────────────────────────────────

	/** Where `/oauth/authorize` leads: to our own page, or back with what is wrong. */
	async authorize(query: string): Promise<string> {
		const found = await this.read(query);
		return 'back' in found ? found.back : pagePath(new URLSearchParams(query));
	}

	/** Nobody is signed in on this site yet. */
	async signedOut(query: string): Promise<SignInStep> {
		const found = await this.read(query);
		if ('back' in found) return { step: 'return', url: found.back };
		if (found.request.prompt !== 'none') return { step: 'login' };
		return this.refuse(found.request, 'login_required', 'Nobody is signed in');
	}

	async ask(user: AuthedUser, query: string): Promise<SignInStep> {
		this.limit(user.did);
		const found = await this.read(query);
		if ('back' in found) return { step: 'return', url: found.back };
		const { request, bot } = found;
		if (!(await this.botAccess.canUseBot(user.did, bot))) throw showError(SANDBOX_ONLY);
		const row = await this.connections.find(user.did, bot.did, 'website');
		if (
			row &&
			request.prompt !== 'consent' &&
			// Any program on their computer could pretend to be this one. A developer's own
			// site has its websites there, too.
			!isLoopback(request.redirect_uri) &&
			(developing(this.config) || !isOnTheirComputer(request.redirect_uri)) &&
			row.origin === originOf(request) &&
			(await this.claims.covers(row, request.scope))
		) {
			return this.goOn(row, request, user);
		}
		if (request.prompt === 'none') {
			return this.refuse(request, 'consent_required', 'The person has to be asked');
		}
		return { step: 'ask', did: user.did, ask: await this.question(user.did, bot, request) };
	}

	async answer(user: AuthedUser, { query, did, answer }: SignInAnswer): Promise<SignInStep> {
		this.limit(user.did);
		if (did !== user.did) {
			throw new HttpException('You use another account now. Reload this page.', 409);
		}
		const found = await this.read(query);
		if ('back' in found) return { step: 'return', url: found.back };
		const { request, bot } = found;
		if (!(await this.botAccess.canUseBot(user.did, bot))) throw showError(SANDBOX_ONLY);
		if (!answer) return this.refuse(request, 'access_denied', 'The person said no');

		let server_id: string | undefined;
		if (request.identity === 'server') {
			const shared = await this.claims.sharedServers(user.did, bot.did);
			server_id = shared.find(({ id }) => id === answer.servers?.[0])?.id;
			if (!server_id || answer.servers?.length !== 1) {
				throw new HttpException('Pick a server where you both are.', 400);
			}
		}
		const row = await this.connections.connect({
			did: user.did,
			bot_did: bot.did,
			kind: 'website',
			identity: request.identity,
			server_id,
			origin: originOf(request),
			needs_grant: false,
			expires_at: answer.days === null ? null : new Date(Date.now() + answer.days * DAY_MS)
		});
		return this.goOn(row, request, user);
	}

	/** Throws for the person to see as long as it isn't certain where the website is. */
	private async read(
		query: string
	): Promise<{ request: SignInRequest; bot: BotWithWebsite } | { back: string }> {
		const given = readWebsite(query);
		const bot = await this.websites.find(given.client_id);
		if (!bot) throw showError("This website isn't registered here, or not anymore.");
		const { redirect_uri } = given;
		if (
			!isRegistered(redirect_uri, bot.website.redirect_uris) ||
			websiteProblem(
				redirect_uri,
				this.config,
				'redirect',
				bot.production_did ? 'websites' : 'programs'
			)
		) {
			throw showError("The address to go back to isn't one that this website registered.");
		}
		const request = readRequest(given);
		if (!Array.isArray(request)) return { request, bot };
		const [error, text] = request;
		return { back: this.withError(redirect_uri, stateOf(given.params), error, text) };
	}

	private withError(uri: string, state: string | null, error: OAuthErrorCode, text: string) {
		return backTo(uri, { error, error_description: text, state, iss: this.siteKey.origin });
	}

	private refuse(request: SignInRequest, error: OAuthErrorCode, text: string): SignInStep {
		return {
			step: 'return',
			url: this.withError(request.redirect_uri, request.state, error, text)
		};
	}

	private async question(
		did: string,
		bot: BotWithWebsite,
		request: SignInRequest
	): Promise<PermissionAsk> {
		const [profile, creator, servers] = await Promise.all([
			this.profiles.getPublicProfile(bot.did).catch(() => null),
			this.creatorOf(bot),
			request.identity === 'server' ? this.claims.sharedServers(did, bot.did) : []
		]);
		return {
			kind: 'website',
			bot_did: bot.did,
			name: profile?.display_name || profile?.username || 'Website',
			avatar_url: profile?.avatar_url ?? null,
			creator,
			origin: originOf(request),
			identity: request.identity,
			abilities: [],
			servers,
			sandbox: bot.sandbox_name ?? null
		};
	}

	/** By username and home, as anyone can take any display name. */
	private async creatorOf(bot: BotRow): Promise<PermissionAsk['creator']> {
		const maker = await this.news.ownerOf(bot);
		// Nobody has checked what a team calls itself.
		if (maker.team) return { name: maker.team.name, certain: false, team: true };
		const did = maker.person;
		if (!did) return null;
		const user = await this.users.findOne({ did });
		const home = user?.syr_instance_url;
		if (!home || !URL.canParse(home)) return null;
		const name = await this.claims.nameOf(did).catch(() => null);
		return { name: `${name?.username ?? did}@${new URL(home).host}`, certain: true };
	}

	private async goOn(
		row: ConnectionRow,
		request: SignInRequest,
		user: AuthedUser
	): Promise<SignInStep> {
		try {
			// So that it fails here and not when the website comes for it.
			await this.claims.of(row, request.scope);
		} catch (err) {
			if (!(err instanceof HomeAway)) throw err;
			return this.refuse(
				request,
				'temporarily_unavailable',
				"The home of this person's identity didn't answer"
			);
		}
		const session = await this.auth.getSession(user.session_id as string);
		if (!session) throw new HttpException('You signed out. Reload this page.', 401);
		const { token, token_hash } = newToken();
		const code: Code = {
			connection: stringToRecordId.encode(row.id),
			client_id: request.client_id,
			redirect_uri: request.redirect_uri,
			code_challenge: request.code_challenge,
			nonce: request.nonce,
			scope: request.scope,
			auth_time: seconds(new Date(session.created_at).getTime()),
			until: Date.now() + CODE_MS
		};
		await this.kv.set('sign_in_code', token_hash, code, REMEMBER_SECONDS);
		await this.connections.touch(row);
		const { redirect_uri, state } = request;
		return {
			step: 'return',
			url: backTo(redirect_uri, { code: token, state, iss: this.siteKey.origin })
		};
	}

	// ── For the website ─────────────────────────────────────────────────

	/** With HTTP Basic if it has a secret, otherwise only by its name. */
	async client(authorization: string | undefined, fields: Fields): Promise<Client> {
		const wrong = () => new OAuthError(401, 'invalid_client', 'The client or its secret is wrong');
		const named = text(fields, 'client_id');
		let client_id = named;
		let secret: string | null = null;
		if (authorization !== undefined) {
			const pair = readBasic(authorization);
			if (!pair || (named && named !== pair[0])) throw wrong();
			[client_id, secret] = pair;
		}
		if (!client_id || 'client_secret' in fields) throw wrong();
		const bot = await this.websites.find(client_id);
		if (!bot || !this.websites.isReally(bot, secret)) throw wrong();
		return { client_id, bot };
	}

	/** Swaps a code for an ID token. */
	async exchange(client: Client, fields: Fields) {
		const type = text(fields, 'grant_type');
		if (!type) throw new OAuthError(400, 'invalid_request', 'grant_type is missing');
		if (type !== 'authorization_code') {
			throw new OAuthError(
				400,
				'unsupported_grant_type',
				'grant_type has to be authorization_code'
			);
		}
		const [given, uri, verifier] = ['code', 'redirect_uri', 'code_verifier'].map((name) => {
			const value = text(fields, name);
			if (!value) throw new OAuthError(400, 'invalid_request', `${name} is missing`);
			return value;
		});
		const wrong = () =>
			new OAuthError(400, 'invalid_grant', 'The code is old, used or for something else');

		const hash = hashToken(given);
		const code = await this.kv.get<Code>('sign_in_code', hash);
		// Somebody else's website can't use it up.
		if (!code || !(await this.isSame(code.client_id, client))) throw wrong();
		const right =
			code.client_id === client.client_id &&
			code.until > Date.now() &&
			code.redirect_uri === uri &&
			code.code_challenge === challengeOf(verifier) &&
			!(await this.kv.has('sign_in_used', hash));
		const row = right ? await this.connections.byId(code.connection) : null;
		if (!row || !(await this.claims.covers(row, code.scope))) {
			// Also ends the token of an earlier use, as `userinfo` looks at this.
			await this.useUp(hash);
			throw wrong();
		}
		const claims = await this.claimsOf(row, code.scope);
		if ((await this.useUp(hash)) !== 1) throw wrong();

		const { token, token_hash } = newToken();
		const kept: Token = {
			connection: code.connection,
			client_id: client.client_id,
			scope: code.scope,
			code: hash
		};
		await this.kv.set('sign_in_token', token_hash, kept, TOKEN_SECONDS);
		const now = seconds(Date.now());
		const id_token = await this.siteKey.signJwt('JWT', {
			iss: this.siteKey.origin,
			aud: client.client_id,
			iat: now,
			exp: now + ID_TOKEN_SECONDS,
			auth_time: code.auth_time,
			nonce: code.nonce,
			...claims
		});
		return {
			token_type: 'Bearer',
			access_token: token,
			expires_in: TOKEN_SECONDS,
			scope: code.scope,
			id_token
		};
	}

	/** The same claims as in the ID token, as they are now. */
	async userinfo(authorization: string | undefined): Promise<Record<string, unknown>> {
		const ended = () => new OAuthError(401, 'invalid_token', 'The access token has ended');
		const given = /^Bearer ([\w-]{20,100})$/i.exec(authorization ?? '')?.[1];
		if (!given) throw ended();
		const token = await this.kv.get<Token>('sign_in_token', hashToken(given));
		if (!token) throw ended();
		const [uses, row, bot] = await Promise.all([
			this.kv.get<{ n: number }>('sign_in_used', token.code),
			this.connections.byId(token.connection),
			this.websites.find(token.client_id)
		]);
		if (uses?.n !== 1 || !row || !bot || !(await this.claims.covers(row, token.scope))) {
			throw ended();
		}
		return this.claimsOf(row, token.scope);
	}

	/** Says nothing about tokens that don't exist or belong to somebody else. */
	async revoke(client: Client, fields: Fields): Promise<void> {
		const given = text(fields, 'token');
		if (!given) throw new OAuthError(400, 'invalid_request', 'token is missing');
		const hash = hashToken(given);
		const token = await this.kv.get<Token>('sign_in_token', hash);
		if (token && (await this.isSame(token.client_id, client))) {
			await this.kv.delete('sign_in_token', hash);
		}
	}

	private async isSame(clientId: string, client: Client): Promise<boolean> {
		return (await this.websites.find(clientId))?.did === client.bot.did;
	}

	private async claimsOf(row: ConnectionRow, scope: Scope): Promise<Record<string, unknown>> {
		try {
			return await this.claims.of(row, scope);
		} catch (err) {
			if (!(err instanceof HomeAway)) throw err;
			throw new OAuthError(
				503,
				'temporarily_unavailable',
				"The home of this person's identity didn't answer"
			);
		}
	}

	/** How often the code has been used, with this one. */
	private async useUp(hash: string): Promise<number> {
		for (let attempt = 0; ; attempt++) {
			try {
				return await this.kv.countUp('sign_in_used', hash, REMEMBER_SECONDS);
			} catch (err) {
				// Two at the same moment: the database lets one of them go first.
				if (attempt === 4) throw err;
				await new Promise((go) => setTimeout(go, 20 * (attempt + 1)));
			}
		}
	}

	private limit(key: string): void {
		const wait = this.asks.take(key);
		if (wait) throw new HttpException('That was a lot at once. Wait a moment.', 429);
	}
}

const seconds = (ms: number) => Math.floor(ms / 1000);
const originOf = (request: SignInRequest) => new URL(request.redirect_uri).origin;
const challengeOf = (verifier: string) =>
	/^[\w.~-]{43,128}$/.test(verifier)
		? createHash('sha256').update(verifier).digest('base64url')
		: null;

/** A field that is there twice is a list, and counts as missing. */
function text(fields: Fields, name: string): string | null {
	const value = fields[name];
	return typeof value === 'string' && value ? value : null;
}

/** OAuth wants both parts URL-encoded before they are put together. */
function readBasic(authorization: string): [string, string] | null {
	const encoded = /^Basic ([\w+/=-]+)$/i.exec(authorization)?.[1];
	if (!encoded) return null;
	const pair = Buffer.from(encoded, 'base64').toString();
	const at = pair.indexOf(':');
	if (at < 1) return null;
	const plain = (part: string) => decodeURIComponent(part.replace(/\+/g, ' '));
	try {
		return [plain(pair.slice(0, at)), plain(pair.slice(at + 1))];
	} catch {
		return null;
	}
}
