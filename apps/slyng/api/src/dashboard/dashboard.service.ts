import { HttpException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
	MAX_DASHBOARD_FRIENDS,
	WsOp,
	stringToRecordId,
	type DashboardChoice,
	type DashboardSession,
	type DashboardSurface,
	type DashboardView,
	type OpenedDashboard,
	type SharedDashboard
} from '@slyng/types';
import { AuthService } from '../auth/auth.service';
import type { AuthedUser } from '../auth/authed-request';
import { MemberAccessService } from '../auth/member-access.service';
import { BotAccessService, SANDBOX_ONLY } from '../bot-access/bot-access.service';
import { ChannelRepository } from '../channel/channel.repository';
import { hashToken, newToken } from '../common/access-token';
import { RateLimit } from '../common/rate-limit';
import { ChatGateway } from '../gateway/chat.gateway';
import { IdentityAliasRepository } from '../idp/identity-alias.repository';
import { IdpAuditService, type IdpAuditAction } from '../idp/idp-audit.service';
import { IdpCryptoService } from '../idp/idp-crypto.service';
import { IdpPublicService } from '../idp/idp-public.service';
import { KvService } from '../idp/kv.service';
import { privateId } from '../idp/private-id';
import { SiteKeyService } from '../idp/site-key.service';
import { BotRepository, type BotWithDashboard } from '../integration/integration.repository';
import { FriendshipRepository, UserBlockRepository } from '../relation/relation.repository';
import { ServerMemberRepository } from '../server/server.repository';
import { VoiceService } from '../voice/voice.service';
import { dashboardProblem } from './dashboard-url';
import { DashboardVisitRepository, type DashboardVisitRow } from './dashboard.repository';

const TICKET_SECONDS = 60;
/** After that it has to be opened again. Every statement checks access anyway. */
const GRANT_SECONDS = 12 * 60 * 60;
const STATEMENT_MS = 5 * 60 * 1000;
const ASK_AGAIN_MS = 60 * 60 * 1000;

/** What a ticket and a grant stand for: one sign-in, one dashboard, one place. */
interface Pass extends Record<string, unknown> {
	session_id: string;
	bot_did: string;
	channel_id: string;
	origin: string;
}

/** What a person is asked about. Agreeing to `friends` includes the profile. */
export type Shared = 'profile' | 'friends';

/** When it may ask again after a no, if that is still to come. */
function askAgain(refused: Date | null | undefined): string | null {
	const at = refused ? new Date(refused).getTime() + ASK_AGAIN_MS : 0;
	return at > Date.now() ? new Date(at).toISOString() : null;
}

/** `code` is one of the errors in the dashboards specification. */
const refuse = (status: number, code: string, message: string, more = {}) =>
	new HttpException({ message, code, ...more }, status);

@Injectable()
export class DashboardService {
	private readonly opens = new RateLimit(1 / 2, 10);
	private readonly statements = new RateLimit(1 / 2, 20);

	constructor(
		private readonly config: ConfigService,
		private readonly bots: BotRepository,
		private readonly channels: ChannelRepository,
		private readonly visits: DashboardVisitRepository,
		private readonly aliases: IdentityAliasRepository,
		private readonly access: MemberAccessService,
		private readonly auth: AuthService,
		private readonly voice: VoiceService,
		private readonly profiles: IdpPublicService,
		private readonly kv: KvService,
		private readonly crypto: IdpCryptoService,
		private readonly siteKey: SiteKeyService,
		private readonly audit: IdpAuditService,
		private readonly gateway: ChatGateway,
		private readonly botAccess: BotAccessService,
		private readonly friendships: FriendshipRepository,
		private readonly blocks: UserBlockRepository,
		private readonly members: ServerMemberRepository
	) {}

	/** The dashboards this person can open in this channel, call or conversation now. */
	async openable(did: string, channelId: string): Promise<DashboardView[]> {
		const { surface, present } = await this.place(did, channelId);
		const bots = [];
		for (const bot of surface ? await this.withDashboard(present, surface) : []) {
			if (await this.botAccess.canUseBot(did, bot)) bots.push(bot);
		}
		return Promise.all(
			bots.map(async (bot) => {
				const origin = new URL(bot.dashboard.url).origin;
				const visit = await this.visits.findOne({ user_id: did, bot_did: bot.did });
				return {
					...(await this.named(bot.did)),
					name: bot.dashboard.name,
					origin,
					first_time: visit?.origin !== origin
				};
			})
		);
	}

	/** What someone who manages channels can add one for. */
	async choices(serverId: string): Promise<DashboardChoice[]> {
		const present = await this.bots.membersWithDashboard(stringToRecordId.decode(serverId));
		const bots = await this.withDashboard(present, 'channel');
		return Promise.all(
			bots.map(async (bot) => {
				const { bot_did, bot_name } = await this.named(bot.did);
				return { bot_did, bot_name, name: bot.dashboard.name };
			})
		);
	}

	/** The person has seen the bot's name and `origin`, and pressed Open. */
	async open(
		user: AuthedUser,
		channelId: string,
		botDid: string,
		origin: string
	): Promise<OpenedDashboard> {
		this.limit(this.opens, user.did);
		const found = await this.find(user.did, channelId, botDid);
		if (new URL(found.bot.dashboard.url).origin !== origin) {
			throw refuse(409, 'not_registered', 'This dashboard has moved. Check its new address.');
		}
		await this.remember(user.did, botDid, origin);
		const pass: Pass = {
			session_id: user.session_id as string,
			bot_did: botDid,
			channel_id: channelId,
			origin
		};
		const { token, token_hash } = newToken();
		await this.kv.set('dashboard_ticket', token_hash, pass, TICKET_SECONDS);
		return { path: `/dashboards/frame/${encodeURIComponent(botDid)}#${token}` };
	}

	/** Whoever has the ticket gets the right to ask for statements, once. */
	async trade(ticket: string): Promise<DashboardSession> {
		const pass = await this.kv
			.getAndDelete<Pass>('dashboard_ticket', hashToken(ticket))
			// Two at the same moment: the database lets one of them have it.
			.catch(() => null);
		if (!pass) throw refuse(401, 'expired', 'Open it again from the app.');
		const { did, bot, surface, where } = await this.check(pass);
		const { token, token_hash } = newToken();
		await this.kv.set('dashboard_grant', token_hash, pass, GRANT_SECONDS);

		const src = new URL(bot.dashboard.url);
		src.searchParams.set('site', this.siteKey.origin);
		const visit = await this.visits.findOne({ user_id: did, bot_did: bot.did });
		const { bot_name, bot_avatar_url } = await this.named(bot.did);
		return {
			grant: token,
			site: this.siteKey.origin,
			src: src.href,
			origin: src.origin,
			name: bot.dashboard.name,
			bot_name,
			bot_avatar_url,
			surface,
			in_server: !!where.server_id,
			shares_profile: !!visit?.shares_profile,
			ask_again_at: askAgain(visit?.refused_at),
			shares_friends: !!visit?.shares_profile && !!visit.shares_friends,
			ask_friends_again_at: askAgain(visit?.friends_refused_at)
		};
	}

	/** Says who opened it, as far as this bot may know, for the next five minutes. */
	async statement(grant: string, nonce: string) {
		const { did, bot, surface, where, origin } = await this.granted(grant);
		this.limit(this.statements, `${did} ${bot.did}`);
		const now = Date.now();
		const visit = await this.visits.findOne({ user_id: did, bot_did: bot.did });
		// It may have moved away and back, and what they agreed to was for the other origin.
		const agreed = visit?.origin === origin;
		const profile = agreed && visit.shares_profile ? await this.sharedProfile(did) : null;
		const friends =
			profile && visit?.shares_friends && where.server_id
				? await this.sharedFriends(did, bot.did, origin, where.server_id)
				: null;
		return this.siteKey.signStatement({
			type: 'slyng.dashboard-launch/0.1',
			audience: origin,
			bot: bot.did,
			private_id: privateId(this.crypto.serverSecret(), this.aliases, did, bot.did),
			surface,
			...where,
			nonce,
			issued_at: new Date(now).toISOString(),
			expires_at: new Date(now + STATEMENT_MS).toISOString(),
			...(profile ? { profile } : {}),
			...(friends ? { friends } : {})
		});
	}

	/** The person's answer to whether this bot may know who they are, or who their friends are. */
	async answer(grant: string, what: Shared, share: boolean): Promise<void> {
		const { did, bot, where } = await this.granted(grant);
		if (what === 'friends' && share && !where.server_id) {
			throw refuse(400, 'not_in_server', 'Friends are only shared in a server.');
		}
		await this.setSharing(did, bot.did, what, share);
	}

	async sharedWith(did: string): Promise<SharedDashboard[]> {
		const visits = await this.visits.findMany(
			{ user_id: did, shares_profile: true },
			{ sort: { field: 'updated_at', order: 'desc' } }
		);
		return Promise.all(
			visits.map(async (visit) => ({
				...(await this.named(visit.bot_did)),
				shares_friends: !!visit.shares_friends
			}))
		);
	}

	/**
	 * `share: false` also counts as a no, so the dashboard can't ask again right away. Friends
	 * are never shared without the profile: one brings the other along, and takes it along.
	 */
	async setSharing(did: string, botDid: string, what: Shared, share: boolean): Promise<void> {
		const visit = await this.visits.findOne({ user_id: did, bot_did: botDid });
		if (!visit) throw refuse(404, 'not_registered', "You haven't opened this dashboard");
		const now = new Date();
		const had = { profile: visit.shares_profile, friends: !!visit.shares_friends };
		const has = {
			profile: what === 'profile' ? share : share || had.profile,
			friends: what === 'friends' ? share : share && had.friends
		};
		const answered = (part: Shared) => part === what || has[part] !== had[part];
		const refused = share ? null : now;
		await this.visits.merge(visit.id, {
			shares_profile: has.profile,
			shares_friends: has.friends,
			...(answered('profile') ? { refused_at: refused } : {}),
			...(answered('friends') ? { friends_refused_at: refused } : {}),
			updated_at: now
		});
		const record = (action: IdpAuditAction) =>
			void this.audit.record({
				actorDid: did,
				action,
				targetKind: 'identity',
				targetId: botDid
			});
		if (has.profile !== had.profile) record(share ? 'dashboard_share' : 'dashboard_unshare');
		if (has.friends !== had.friends) {
			record(share ? 'dashboard_share_friends' : 'dashboard_unshare_friends');
		}
		this.changed(did, botDid);
	}

	/** The only origin that a page for this bot may frame, or null. */
	async frameOrigin(botDid: string): Promise<string | null> {
		const [bot] = await this.withDashboard([botDid]);
		return bot ? new URL(bot.dashboard.url).origin : null;
	}

	/** Someone whose account is on another site shares only the ID from here. */
	private async sharedProfile(did: string) {
		const profile = await this.profiles.getPublicProfile(did).catch(() => null);
		return {
			did,
			...(profile?.username ? { username: profile.username } : {}),
			...(profile?.display_name ? { display_name: profile.display_name } : {}),
			...(profile?.avatar_url ? { avatar: profile.avatar_url } : {})
		};
	}

	/**
	 * The friends this bot may hear of. They weren't asked, so it is only told of those who
	 * are in the same server and already tell it who they are themselves.
	 */
	private async sharedFriends(
		did: string,
		botDid: string,
		origin: string,
		serverId: string
	): Promise<string[]> {
		const current = (dids: string[]) => dids.map((id) => this.aliases.current(id));
		const friends = [...new Set(current(await this.friendships.friendsOf(did)))];
		const [here, sharing, blocked] = (
			await Promise.all([
				this.members.membersAmong(stringToRecordId.decode(serverId), friends),
				this.visits.sharing(botDid, origin, friends),
				this.blocks.blockedAmong(did, friends)
			])
		).map((dids) => new Set(current(dids)));
		return (
			friends
				.filter((id) => id !== did && here.has(id) && sharing.has(id) && !blocked.has(id))
				// Says nothing about who became a friend when, and a long list ends at the same place.
				.sort()
				.slice(0, MAX_DASHBOARD_FRIENDS)
		);
	}

	/** Who else is there, and what kind of place it is. */
	private async place(
		did: string,
		channelId: string
	): Promise<{ surface: DashboardSurface | null; present: string[]; server?: string }> {
		const nowhere = { surface: null, present: [] };
		const channel = await this.channels.findById(channelId);
		if (!channel || channel.deleted) return nowhere;
		if (!(await this.access.canReadChannels(did, [channelId])).has(channelId)) return nowhere;
		if (channel.type === 'dashboard' && channel.server_id && channel.bot_did) {
			const bot = channel.bot_did;
			const server = stringToRecordId.encode(channel.server_id);
			const there = await this.access.isAllowed(bot, server);
			return { surface: 'channel', present: there ? [bot] : [], server };
		}
		if (channel.type === 'voice') {
			const people = this.voice.getChannelUsers(channelId).map((user) => user.user_id);
			const server = channel.server_id ? stringToRecordId.encode(channel.server_id) : undefined;
			return { surface: 'call', present: people.includes(did) ? people : [], server };
		}
		if (channel.type === 'direct') {
			return { surface: 'dm', present: await this.access.participantsOf(channelId) };
		}
		return nowhere;
	}

	private async withDashboard(
		dids: string[],
		surface?: DashboardSurface
	): Promise<BotWithDashboard[]> {
		const bots = await this.bots.withDashboard(dids);
		return bots.filter(
			({ dashboard, production_did }) =>
				(!surface || dashboard.surfaces.includes(surface)) &&
				!dashboardProblem(dashboard.url, this.config, !!production_did)
		);
	}

	private async find(did: string, channelId: string, botDid: string) {
		const { surface, present, server } = await this.place(did, channelId);
		if (!surface || !present.includes(botDid)) {
			throw refuse(403, 'bot_not_here', "This bot isn't here anymore.");
		}
		const [bot] = await this.withDashboard([botDid], surface);
		if (!bot) throw refuse(403, 'not_registered', "This bot doesn't have a dashboard for here.");
		if (!(await this.botAccess.canUseBot(did, bot))) {
			throw refuse(403, 'bot_not_here', SANDBOX_ONLY);
		}
		return { bot, surface, server };
	}

	private async granted(grant: string) {
		const pass = await this.kv.get<Pass>('dashboard_grant', hashToken(grant));
		if (!pass) throw refuse(401, 'expired', 'Open it again from the app.');
		return this.check(pass);
	}

	/** Whether it could still be opened at this moment, by a person still signed in. */
	private async check(pass: Pass) {
		const session = await this.auth.getSession(pass.session_id);
		if (!session || new Date(session.token_expires_at) < new Date()) {
			throw refuse(401, 'expired', 'You signed out. Open it again from the app.');
		}
		const { bot, surface, server } = await this.find(session.did, pass.channel_id, pass.bot_did);
		if (new URL(bot.dashboard.url).origin !== pass.origin) {
			throw refuse(409, 'not_registered', 'This dashboard has moved. Open it again from the app.');
		}
		// The bot can look up who is in a direct message, and nobody agreed to that yet.
		const where: { server_id?: string; channel_id?: string } = server
			? { server_id: server, channel_id: pass.channel_id }
			: {};
		return { did: session.did, bot, surface, where, origin: pass.origin };
	}

	private async remember(did: string, botDid: string, origin: string): Promise<void> {
		const visit = await this.visits.findOne({ user_id: did, bot_did: botDid });
		if (visit?.origin === origin) return;
		const now = new Date();
		// Whoever has the new origin hasn't been approved for anything.
		const fresh: Partial<DashboardVisitRow> = {
			origin,
			shares_profile: false,
			refused_at: null,
			shares_friends: false,
			friends_refused_at: null,
			updated_at: now
		};
		if (visit) await this.visits.merge(visit.id, fresh);
		else {
			await this.visits.create({ ...fresh, user_id: did, bot_did: botDid, created_at: now });
		}
		this.changed(did, botDid);
	}

	private async named(botDid: string): Promise<Omit<SharedDashboard, 'shares_friends'>> {
		const profile = await this.profiles.getPublicProfile(botDid).catch(() => null);
		return {
			bot_did: botDid,
			bot_name: profile?.display_name || profile?.username || 'Bot',
			bot_avatar_url: profile?.avatar_url ?? null
		};
	}

	private limit(limit: RateLimit, key: string): void {
		const wait = limit.take(key);
		if (wait) {
			throw refuse(429, 'too_many_requests', 'That was a lot at once. Wait a moment.', {
				retry_after: wait / 1000
			});
		}
	}

	private changed(did: string, bot_did: string): void {
		this.gateway.emitToUser(did, { op: WsOp.DASHBOARD_UPDATE, d: { bot_did } });
	}
}
