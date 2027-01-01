import {
	BadRequestException,
	ForbiddenException,
	Injectable,
	NotFoundException
} from '@nestjs/common';
import {
	canonicalize,
	idOf,
	isInServers,
	isSignedBy,
	type GrantRequest,
	type IdentityStatement,
	type Signed
} from '@slyng/key-trees';
import { SignedGrantRequestSchema } from '@slyng/key-trees/verify';
import {
	stringToRecordId,
	WsOp,
	type GrantUpdate,
	type PermissionAnswer,
	type PermissionAnswered,
	type PermissionAsk
} from '@slyng/types';
import { MemberAccessService } from '../auth/member-access.service';
import { BotAccessService, SANDBOX_ONLY } from '../bot-access/bot-access.service';
import { BotNewsService } from '../bot-access/bot-news.service';
import { ChatGateway } from '../gateway/chat.gateway';
import { ConnectionsService } from '../grants/connections.service';
import { GrantError } from '../grants/grant-error';
import { UsedNonceRepository } from '../grants/grants.repository';
import { GrantsService } from '../grants/grants.service';
import { IdentityAliasRepository } from '../idp/identity-alias.repository';
import { IdpAuditService } from '../idp/idp-audit.service';
import { IdpCryptoService } from '../idp/idp-crypto.service';
import { IdpPublicService } from '../idp/idp-public.service';
import { InstanceConfigService } from '../idp/instance-config.service';
import { KvService } from '../idp/kv.service';
import { privateId } from '../idp/private-id';
import { SiteKeyService } from '../idp/site-key.service';
import { BotRepository, type BotRow } from '../integration/integration.repository';
import {
	ServerMemberRepository,
	ServerRepository,
	ServerRoleRepository
} from '../server/server.repository';
import type { z } from 'zod';
import { ReadersService } from './readers.service';

const MAX_MS = 10 * 60_000;
/** Clocks are never quite the same. */
const SKEW_MS = 60_000;
/** How long a bot can come back for an answer it missed. */
const ANSWER_S = 60 * 60;
const REFUSED_S = 60 * 60;
const DAY_MS = 24 * 60 * 60_000;

type SignedRequest = z.infer<typeof SignedGrantRequestSchema>;
interface Open {
	bot_did: string;
	request: SignedRequest;
}
interface Answered {
	bot_did: string;
	did: string;
	news: GrantUpdate;
}

/**
 * How a bot asks to know someone or to act for them: a request signed by its own
 * key, an answer on the site's screen, and the grant over the bot's own connection.
 * https://docs.slyng.gg/specs/bot-grants#asking
 */
@Injectable()
export class RequestsService {
	constructor(
		private readonly kv: KvService,
		private readonly grants: GrantsService,
		private readonly connections: ConnectionsService,
		private readonly nonces: UsedNonceRepository,
		private readonly bots: BotRepository,
		private readonly servers: ServerRepository,
		private readonly members: ServerMemberRepository,
		private readonly roles: ServerRoleRepository,
		private readonly access: MemberAccessService,
		private readonly instance: InstanceConfigService,
		private readonly siteKey: SiteKeyService,
		private readonly profiles: IdpPublicService,
		private readonly crypto: IdpCryptoService,
		private readonly aliases: IdentityAliasRepository,
		private readonly audit: IdpAuditService,
		private readonly gateway: ChatGateway,
		private readonly readers: ReadersService,
		private readonly news: BotNewsService,
		private readonly botAccess: BotAccessService
	) {}

	// ── The bot ─────────────────────────────────────────────────────────

	async ask(bot_did: string, input: unknown): Promise<{ id: string; url: string }> {
		const parsed = SignedGrantRequestSchema.safeParse(input);
		if (!parsed.success) {
			const [issue] = parsed.error.issues;
			throw new BadRequestException(
				`The request is not valid: ${[issue.path.join('.'), issue.message].filter(Boolean).join(': ')}`
			);
		}
		const request = parsed.data;
		await this.assertSigned(bot_did, request);
		if (request.site !== this.siteKey.origin) throw new GrantError('grant_wrong_site');
		const [from, to] = [request.issued_at, request.expires_at].map((at) => +new Date(at));
		const now = Date.now();
		if (from > now + SKEW_MS || to <= now || to - from > MAX_MS) {
			throw new GrantError('action_invalid', 'bad_time');
		}
		if (request.depth) throw new BadRequestException('depth has to be 0 on this site');
		if (!(await this.grants.isNewKey(request.key))) {
			throw new BadRequestException('This key was used before. Make a new one for each request');
		}
		const bot = await this.bot(bot_did);
		if (request.return_to && originOf(request.return_to) !== originOf(bot.dashboard?.url)) {
			throw new BadRequestException(
				"return_to has to be on the bot's own website, which its creator sets on the site"
			);
		}
		if (request.abilities.length && !(await this.instance.botsMayActForMembers())) {
			throw new GrantError('server_not_allowed');
		}
		// Only if it asked in these words. Else it could try DIDs to find out whose private ID refused.
		if (await this.kv.has('grant_refused', askedAs(bot_did, request.person))) {
			throw new GrantError('request_refused');
		}
		if (!(await this.nonces.use(request.key, request.nonce, new Date(to + SKEW_MS)))) {
			throw new GrantError('action_repeated');
		}
		const id = idOf(request);
		const open: Open = { bot_did, request };
		await this.kv.set('grant_request', id, open, Math.ceil((to - now) / 1000));
		return { id, url: `${this.siteKey.origin}/permissions/${id}` };
	}

	/** For a bot that was away when it was answered. Null while it is still open. */
	async answerTo(bot_did: string, id: string): Promise<GrantUpdate | null> {
		const answer = await this.kv.get<Answered>('grant_answer', id);
		if (answer?.bot_did === bot_did) return answer.news;
		const open = await this.kv.get<Open>('grant_request', id);
		if (open?.bot_did === bot_did) return null;
		throw new NotFoundException('This request has run out');
	}

	// ── The person ──────────────────────────────────────────────────────

	async show(did: string, id: string): Promise<PermissionAsk> {
		const { bot_did, request } = await this.openFor(did, id);
		const bot = await this.bot(bot_did);
		const [its, maker] = await Promise.all([
			this.profiles.getPublicProfile(bot_did).catch(() => null),
			this.news.makerOf(bot)
		]);
		return {
			kind: 'bot',
			bot_did,
			name: nameOf(its) ?? 'Bot',
			avatar_url: its?.avatar_url ?? null,
			// The account is certain. Who is behind it, nobody has checked.
			creator: maker && { name: maker.name, certain: false, ...(maker.team && { team: true }) },
			sandbox: bot.sandbox_name ?? null,
			origin: null,
			identity: request.identity,
			abilities: request.abilities,
			servers: await this.sharedBy(did, bot_did, request.servers),
			...(request.servers && { limited: true })
		};
	}

	async allow(did: string, id: string, answer: PermissionAnswer): Promise<PermissionAnswered> {
		const { bot_did, request } = await this.openFor(did, id);
		await this.assertSigned(bot_did, request);
		const abilities = [...new Set(answer.abilities)];
		const asked = new Set(request.abilities.map((a) => a.id));
		if (answer.identity !== request.identity || !abilities.every((a) => asked.has(a))) {
			throw new BadRequestException("The bot didn't ask for this");
		}
		if (request.abilities.some((a) => a.required && !abilities.includes(a.id))) {
			throw new BadRequestException("The bot can't work without what is marked as needed");
		}
		const offered = await this.sharedBy(did, bot_did, request.servers);
		if (!(answer.servers ?? []).every((s) => offered.some((o) => o.id === s))) {
			throw new BadRequestException('You and the bot both have to be in that server');
		}
		if (request.identity === 'server' && answer.servers?.length !== 1) {
			throw new BadRequestException('Pick one server');
		}
		const inServers = abilities.some(isInServers);
		if (request.servers && inServers && !answer.servers) {
			throw new BadRequestException('Pick from the servers that the bot asked for');
		}
		if (request.abilities.length && !abilities.length) {
			throw new BadRequestException('Choose at least one thing it may do');
		}

		await this.take(id);
		let news: GrantUpdate;
		try {
			news = abilities.length
				? {
						state: 'granted',
						request: id,
						grant: canonicalize(
							await this.grants.createBotGrant({
								did,
								bot_did,
								key: request.key,
								abilities,
								servers: answer.servers,
								days: answer.days
							})
						),
						statement: null
					}
				: {
						state: 'granted',
						request: id,
						grant: null,
						statement: canonicalize(await this.introduce(did, bot_did, id, request, answer))
					};
		} catch (err) {
			// So that the person can try again.
			const left = Math.ceil((+new Date(request.expires_at) - Date.now()) / 1000);
			if (left > 0) await this.kv.set('grant_request', id, { bot_did, request }, left);
			throw err;
		}
		await this.tell(did, bot_did, id, news);
		if (abilities.includes('dms.read')) await this.readers.changed(did);
		return backTo(request);
	}

	async refuse(did: string, id: string): Promise<PermissionAnswered> {
		const { bot_did, request } = await this.openFor(did, id);
		await this.take(id);
		for (const key of [this.pairOf(bot_did, did), askedAs(bot_did, request.person)]) {
			await this.kv.set('grant_refused', key, true, REFUSED_S);
		}
		await this.tell(did, bot_did, id, { state: 'refused', request: id, code: 'request_refused' });
		void this.audit.record({
			actorDid: did,
			action: 'grant_refuse',
			targetKind: 'identity',
			targetId: bot_did
		});
		return backTo(request);
	}

	// ── Helpers ─────────────────────────────────────────────────────────

	/** Only for who it was made for, or someone could get the grant of another into their account. */
	private async openFor(did: string, id: string): Promise<Open> {
		const open = await this.kv.get<Open>('grant_request', id);
		const isOver = !open || (await this.kv.has('grant_refused', this.pairOf(open.bot_did, did)));
		if (isOver) throw new NotFoundException('This request has run out, or was answered already');
		if (this.pairOf(open.bot_did, open.request.person) !== this.pairOf(open.bot_did, did)) {
			throw new ForbiddenException('The bot asked somebody else. Ask it for a link of your own');
		}
		if (!(await this.botAccess.canUse(did, open.bot_did))) {
			throw new ForbiddenException(SANDBOX_ONLY);
		}
		return open;
	}

	/** One of two answers at once wins. */
	private async take(id: string): Promise<void> {
		if (!(await this.kv.getAndDelete('grant_request', id))) {
			throw new NotFoundException('This request has run out, or was answered already');
		}
	}

	private async tell(did: string, bot_did: string, id: string, news: GrantUpdate) {
		const answer: Answered = { did, bot_did, news };
		await this.kv.set('grant_answer', id, answer, ANSWER_S);
		this.gateway.emitToUser(bot_did, { op: WsOp.GRANT_UPDATE, d: news });
	}

	/** By the key the bot has now, so that one it lost can't ask for anything anymore. */
	private async assertSigned(bot_did: string, request: SignedRequest): Promise<void> {
		const own = await this.grants.ownKeyOf(bot_did);
		if (!own)
			throw new BadRequestException('This bot has no key of its own yet. Register one first');
		if (request.bot !== bot_did || !isSignedBy(request, own.key)) {
			throw new GrantError('action_invalid', 'bad_signature');
		}
	}

	private async bot(did: string): Promise<BotRow> {
		const bot = await this.bots.findOne({ did });
		if (!bot) throw new NotFoundException('Bot not found');
		return bot;
	}

	/** The same for someone's DID and their private ID. */
	private pairOf(bot_did: string, person: string): string {
		return person.startsWith('pid_') ? person : this.privateId(person, bot_did);
	}
	private privateId(did: string, bot_did: string): string {
		return privateId(this.crypto.serverSecret(), this.aliases, this.aliases.current(did), bot_did);
	}

	private async sharedBy(did: string, bot_did: string, only?: string[]) {
		const [mine, its] = await Promise.all(
			[did, bot_did].map((user_id) => this.members.findMany({ user_id }))
		);
		const there = new Set(its.map((m) => stringToRecordId.encode(m.server_id)));
		const both = mine
			.map((m) => stringToRecordId.encode(m.server_id))
			.filter((id) => there.has(id) && (!only || only.includes(id)));
		const rows = await this.servers.findByIds(both);
		const open = await Promise.all(
			rows.map((s) => this.access.isAllowed(did, stringToRecordId.encode(s.id)))
		);
		return rows
			.filter((_, i) => open[i])
			.map((s) => ({ id: stringToRecordId.encode(s.id), name: s.name }))
			.sort((a, b) => a.name.localeCompare(b.name));
	}

	/** Without a grant the bot gets the site's word for who it is, and nothing it could act with. */
	private async introduce(
		did: string,
		bot_did: string,
		id: string,
		{ identity }: GrantRequest,
		{ servers, days }: PermissionAnswer
	): Promise<Signed<IdentityStatement>> {
		const server_id = identity === 'server' ? servers?.[0] : undefined;
		const statement = await this.siteKey.signStatement({
			type: 'syr.identity/0.1' as const,
			bot: bot_did,
			request: id,
			identity,
			person: identity === 'site' ? did : this.privateId(did, bot_did),
			...(server_id && { server: await this.placeOf(did, server_id) }),
			issued_at: new Date().toISOString()
		});
		// Approving less later doesn't take back what it knows because of a grant.
		if (!(await this.grants.grantsFor(did, bot_did)).length) {
			await this.connections.connect({
				did,
				bot_did,
				kind: 'bot',
				identity,
				server_id,
				needs_grant: false,
				expires_at: days === null ? null : new Date(Date.now() + days * DAY_MS)
			});
		}
		return statement;
	}

	private async placeOf(did: string, id: string) {
		const server = stringToRecordId.decode(id);
		const [profile, member, roles] = await Promise.all([
			this.profiles.getPublicProfile(did).catch(() => null),
			this.members.findOne({ user_id: did, server_id: server }),
			this.roles.findMany({ server_id: server })
		]);
		const held = new Set(member?.role_ids.map((role) => stringToRecordId.encode(role)));
		return {
			id,
			username: profile?.username ?? null,
			display_name: profile?.display_name ?? null,
			avatar_url: profile?.avatar_url ?? null,
			nickname: member?.nickname ?? null,
			roles: roles
				.map((role) => ({ id: stringToRecordId.encode(role.id), name: role.name }))
				.filter((role) => held.has(role.id))
		};
	}
}

const nameOf = (profile: { display_name?: string | null; username?: string | null } | null) =>
	profile?.display_name || profile?.username || null;

const originOf = (url?: string) => (url ? new URL(url).origin : null);

/** Through the browser goes only what the bot sent along itself. */
function backTo({ return_to, state }: GrantRequest): PermissionAnswered {
	if (!return_to) return { return_to: null };
	const url = new URL(return_to);
	if (state !== undefined) url.searchParams.set('state', state);
	return { return_to: url.href };
}

const askedAs = (bot_did: string, person: string) => `asked ${bot_did} ${person}`;
