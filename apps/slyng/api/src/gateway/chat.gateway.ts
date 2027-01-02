import {
	WebSocketGateway,
	WebSocketServer,
	SubscribeMessage,
	OnGatewayConnection,
	OnGatewayDisconnect,
	MessageBody,
	ConnectedSocket
} from '@nestjs/websockets';
import type { AuthedRequest } from '../auth/authed-request';
import { Inject, Optional, Logger, forwardRef, type OnModuleInit } from '@nestjs/common';
import { Subject } from 'rxjs';
import { Server, WebSocket } from 'ws';
import {
	WsOp,
	WsIdentifyPayloadSchema,
	WsPresenceUpdatePayloadSchema,
	WsSubscribePayloadSchema,
	WsTypingStartPayloadSchema,
	WsUnwatchProfilesPayloadSchema,
	WsVoiceStateUpdatePayloadSchema,
	WsWatchProfilesPayloadSchema,
	type IdentityChanged,
	type WsIdentifyPayload,
	type WsPresenceUpdatePayload,
	type WsTypingStartPayload,
	type WsVoiceStateUpdatePayload,
	type WsWatchProfileEntry
} from '@slyng/types';
import { parseFrame, parseListField, type ListField } from './ws-payloads';
import { VoiceService, type VoiceState } from '../voice/voice.service';
import { LiveKitService } from '../voice/livekit.service';
import { TooManyCalls } from '../voice/too-many-calls';
import { AuthService } from '../auth/auth.service';
import { UserRepository } from '../auth/user.repository';
import { MemberAccessService } from '../auth/member-access.service';
import { ProfileWatcherService } from '../profile-watcher/profile-watcher.service';
import { serializeForWire } from '../common/serialize';
import { signedBy } from '../common/acting';
import { describeError } from '../common/describe-error';
import { isChannelTopic } from '../common/channel-topics';
import { IdentityAliasRepository } from '../idp/identity-alias.repository';
import { RECONNECT, type GatewayClient } from './connection';

// Element contracts, read off the generated payload schemas rather than
// restated next to them. A second hand-written definition of a wire shape is
// exactly what drifted the first time — `WsUnwatchProfilesPayload.dids` spent
// its life declared required while the handler read it as optional.
const CHANNEL_TOPIC_ID = WsSubscribePayloadSchema.shape.channel_ids.element;
const WATCHED_DID = WsUnwatchProfilesPayloadSchema.shape.dids.unwrap().element;
const WATCH_PROFILE_ENTRY = WsWatchProfilesPayloadSchema.shape.profiles.element;

interface ClientState {
	userId: string | null;
	sessionId?: string;
	/** Bots only: which of its tokens this is signed in with. */
	botTokenId?: string;
	/** When it signed in. */
	since?: Date;
	subscribedChannels: Set<string>;
	lastHeartbeat: number;
	/** Set while it is being worked out who this is. */
	identifying?: Promise<void>;
}

interface PresenceRecord {
	status: 'online' | 'idle' | 'dnd' | 'invisible';
	custom_status?: string;
	custom_emoji?: string;
}

/** What can take away someone's right to be in a call. */
const CHANGES_ACCESS = new Set<number>([
	WsOp.CHANNEL_UPDATE,
	WsOp.CATEGORY_UPDATE,
	WsOp.CATEGORY_DELETE,
	WsOp.MEMBER_UPDATE,
	// Also when one comes back from the trash.
	WsOp.ROLE_CREATE,
	WsOp.ROLE_UPDATE,
	WsOp.ROLE_DELETE,
	WsOp.PERMISSION_OVERRIDE_UPDATE
]);

const stateUpdate = (state: VoiceState) => ({
	user_id: state.user_id,
	channel_id: state.channel_id,
	self_mute: state.self_mute,
	self_deaf: state.self_deaf,
	server_mute: state.server_mute,
	server_deaf: state.server_deaf,
	has_camera: state.has_camera,
	has_screen: state.has_screen,
	action: 'state_update'
});

@WebSocketGateway({ path: '/ws' })
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect, OnModuleInit {
	@WebSocketServer()
	server!: Server;

	/** Whatever a server's members are told, to notice who came and went. */
	readonly serverEvents = new Subject<{ serverId: string; event: { op: number; d: unknown } }>();

	private readonly logger = new Logger(ChatGateway.name);
	private clients = new Map<GatewayClient, ClientState>();
	private readonly voiceTurns = new WeakMap<GatewayClient, Promise<void>>();
	private readonly callChecks = new Map<string, NodeJS.Timeout>();
	private userSockets = new Map<string, Set<GatewayClient>>();
	/** The connection that each person's call was joined over. */
	private readonly callers = new Map<string, GatewayClient>();
	// Per-user real status. Invisible users are stored truthfully here but
	// broadcast as 'offline' to everyone except themselves.
	private presences = new Map<string, PresenceRecord>();

	/** Status visible to other users (invisible → offline). */
	private publicStatus(userId: string): 'online' | 'idle' | 'dnd' | 'offline' {
		const p = this.presences.get(userId);
		if (!p) return 'offline';
		return p.status === 'invisible' ? 'offline' : p.status;
	}

	constructor(
		private readonly users: UserRepository,
		@Optional() @Inject(VoiceService) private readonly voiceService?: VoiceService,
		@Optional() @Inject(AuthService) private readonly authService?: AuthService,
		@Optional() @Inject(MemberAccessService) private readonly memberAccess?: MemberAccessService,
		@Optional()
		@Inject(forwardRef(() => ProfileWatcherService))
		private readonly profileWatcher?: ProfileWatcherService,
		@Optional() @Inject(LiveKitService) private readonly livekit?: LiveKitService,
		@Optional()
		@Inject(IdentityAliasRepository)
		private readonly aliases?: IdentityAliasRepository
	) {}

	/**
	 * `memberAccess` is `@Optional()` so the gateway can be constructed without
	 * the auth graph, but `GatewayModule` imports `AuthModule`, which exports
	 * `MemberAccessService` — so in a correctly wired app it is always present.
	 *
	 * Absent, every subscription authorisation below fails closed. That is the
	 * safe direction but a silent one, and a gateway that refuses every
	 * subscribe looks like a permissions bug rather than a wiring bug. Say so
	 * once, loudly, at boot.
	 */
	onModuleInit() {
		this.authService?.sessionsEnded.subscribe((did) => this.endSessions(did, 'Sign in again.'));
		if (!this.memberAccess) {
			this.logger.error(
				'MemberAccessService was not injected — every SUBSCRIBE will be denied. ' +
					'Check that GatewayModule still imports AuthModule.'
			);
		}
	}

	async handleConnection(client: GatewayClient, req: AuthedRequest) {
		this.clients.set(client, {
			userId: null,
			subscribedChannels: new Set(),
			lastHeartbeat: Date.now()
		});

		const cookieHeader: string | undefined = req?.headers?.cookie;
		this.logger.log(
			`WS connect total=${this.clients.size} cookie=${cookieHeader ? 'present' : 'MISSING'} authService=${this.authService ? 'yes' : 'no'}`
		);

		if (this.authService && cookieHeader) {
			const match = cookieHeader.match(/slyng_session=([^;]+)/);
			if (match) {
				this.logger.log(`WS auto-identify with token ${match[1].slice(0, 8)}...`);
				await this.handleIdentify(client, { token: match[1] });
			} else {
				this.logger.warn(`WS connect: cookie present but no slyng_session cookie`);
			}
		}
	}

	async handleDisconnect(client: GatewayClient) {
		const state = this.clients.get(client);
		// First, so that a call it is just joining isn't left behind.
		this.clients.delete(client);
		if (state?.userId) {
			if (this.callers.get(state.userId) === client) this.callers.delete(state.userId);
			const sockets = this.userSockets.get(state.userId);
			sockets?.delete(client);
			if (!sockets || sockets.size === 0) {
				this.userSockets.delete(state.userId);
				this.presences.delete(state.userId);
				// Broadcast offline to everyone
				this.broadcastPresenceUpdate(state.userId, { status: 'offline' });
			}
			// Evict from any voice channel they were in — the client can't
			// send a clean VOICE_STATE_UPDATE on reload/crash, so the server
			// has to reconcile. For a person only on the LAST socket, so that
			// a second tab staying open doesn't kick them. Each call of a bot
			// belongs to the connection it joined with.
			if (state.botTokenId || !this.userSockets.has(state.userId)) {
				try {
					await this.leaveCalls(state.userId, state.botTokenId ? { by: client } : {});
				} catch (err) {
					this.logger.warn(`Voice cleanup failed on disconnect: ${describeError(err)}`);
				}
			}
		}
		this.profileWatcher?.forgetClient(client);
	}

	@SubscribeMessage('message')
	handleMessage(
		@ConnectedSocket() client: GatewayClient,
		@MessageBody() msg: { op: number; d: unknown }
	) {
		const state = this.clients.get(client);
		// Clients subscribe right after signing in, without waiting for READY.
		if (state?.identifying && msg.op !== WsOp.IDENTIFY && msg.op !== WsOp.HEARTBEAT) {
			void state.identifying.then(() => this.handleMessage(client, msg));
			return;
		}
		this.logger.log(`WS recv op=${msg.op} userId=${state?.userId?.slice(0, 24) ?? 'NONE'}`);
		try {
			switch (msg.op) {
				case WsOp.IDENTIFY: {
					const frame = parseFrame(WsIdentifyPayloadSchema, msg.d);
					if (!frame.ok) {
						this.rejectFrame(client, msg.op, frame.reason);
						break;
					}
					this.settle(msg.op, this.handleIdentify(client, frame.value));
					break;
				}
				case WsOp.HEARTBEAT:
					// No payload to check. The client sends `{"op":2,"d":null}` and
					// the handler reads nothing off `d`, so there is no contract
					// here to state or to violate.
					this.handleHeartbeat(client);
					break;
				case WsOp.SUBSCRIBE: {
					const frame = parseListField(msg.d, 'channel_ids', CHANNEL_TOPIC_ID, {
						optional: false
					});
					if (!frame.ok) {
						this.rejectFrame(client, msg.op, frame.reason);
						break;
					}
					this.noteSalvage(client, msg.op, 'channel_ids', frame.value);
					this.settle(msg.op, this.handleSubscribe(client, frame.value.items));
					break;
				}
				case WsOp.UNSUBSCRIBE: {
					// Same payload shape as SUBSCRIBE, deliberately sharing its
					// schema: there is no `WsUnsubscribePayload`, and if the two
					// frames ever diverge on the wire this is the seam to split.
					const frame = parseListField(msg.d, 'channel_ids', CHANNEL_TOPIC_ID, {
						optional: false
					});
					if (!frame.ok) {
						this.rejectFrame(client, msg.op, frame.reason);
						break;
					}
					this.noteSalvage(client, msg.op, 'channel_ids', frame.value);
					this.handleUnsubscribe(client, frame.value.items);
					break;
				}
				case WsOp.TYPING_START: {
					const frame = parseFrame(WsTypingStartPayloadSchema, msg.d);
					if (!frame.ok) {
						this.rejectFrame(client, msg.op, frame.reason);
						break;
					}
					this.settle(msg.op, this.handleTypingStart(client, frame.value));
					break;
				}
				case WsOp.PRESENCE_UPDATE: {
					const frame = parseFrame(WsPresenceUpdatePayloadSchema, msg.d);
					if (!frame.ok) {
						this.rejectFrame(client, msg.op, frame.reason);
						break;
					}
					this.settle(msg.op, this.handlePresenceUpdate(client, frame.value));
					break;
				}
				case WsOp.VOICE_STATE_UPDATE: {
					const frame = parseFrame(WsVoiceStateUpdatePayloadSchema, msg.d);
					if (!frame.ok) {
						this.rejectFrame(client, msg.op, frame.reason);
						break;
					}
					this.settle(
						msg.op,
						this.inTurn(client, () => this.handleVoiceStateUpdate(client, frame.value))
					);
					break;
				}
				case WsOp.WATCH_PROFILES: {
					const frame = parseListField(msg.d, 'profiles', WATCH_PROFILE_ENTRY, {
						optional: false
					});
					if (!frame.ok) {
						this.rejectFrame(client, msg.op, frame.reason);
						break;
					}
					this.noteSalvage(client, msg.op, 'profiles', frame.value);
					this.handleWatchProfiles(client, frame.value.items);
					break;
				}
				case WsOp.UNWATCH_PROFILES: {
					const frame = parseListField(msg.d, 'dids', WATCHED_DID, { optional: true });
					if (!frame.ok) {
						this.rejectFrame(client, msg.op, frame.reason);
						break;
					}
					this.noteSalvage(client, msg.op, 'dids', frame.value);
					// Absent is not the same as empty: no `dids` means drop every
					// watch this socket holds, `[]` means drop none. Collapsing the
					// two would silently leak watches on the disconnect path.
					this.handleUnwatchProfiles(client, frame.value.absent ? undefined : frame.value.items);
					break;
				}
				// Ops 100-102 (WebRTC signaling) removed — LiveKit handles media routing
			}
		} catch (err) {
			// Synchronous handlers. Nest's ws adapter already swallows these, but
			// silently — a thrown frame would vanish with no record of it.
			this.logger.error(`WS op=${msg.op} handler threw: ${describeError(err)}`);
		}
	}

	/**
	 * Keeps an async handler's failure scoped to the frame that caused it.
	 *
	 * `handleMessage` is synchronous and `@nestjs/platform-ws` wraps only the
	 * synchronous call, so a promise rejected by one of the handlers below has
	 * nowhere to go: Node's default turns an unhandled rejection into a process
	 * exit. Every payload here is a client-supplied `unknown` behind a cast, so
	 * one malformed frame from any authenticated socket was enough to take the
	 * API down — `{"op":6,"d":null}` reaching `data.status` did it.
	 *
	 * Handlers are dispatched fire-and-forget on purpose: a frame must not block
	 * the socket's read loop. So the fix is to give the rejection somewhere to
	 * go, not to await it.
	 */
	private settle(op: number, result: unknown) {
		if (result instanceof Promise) {
			result.catch((err) => this.logger.error(`WS op=${op} handler failed: ${describeError(err)}`));
		}
	}

	/**
	 * A frame that missed its op's contract: recorded, then dropped.
	 *
	 * The socket stays open on purpose. The realistic sender is a client one
	 * version behind or one bad entry deep, not an attacker, and closing on it
	 * would cost that client every subscription it holds — a worse outcome than
	 * the frame it got wrong. The op and the sender are enough to find it; the
	 * payload never goes in the line, because IDENTIFY's is a session token
	 * and PRESENCE_UPDATE's is user-authored text.
	 *
	 * Validation composes with `settle()` rather than replacing it: the checks
	 * in `ws-payloads.ts` stop what is recognisably garbage before a handler
	 * written against a shape it never verified ever sees it, and `settle()`
	 * still owns whatever a handler throws on a structurally valid frame.
	 *
	 * Every schema behind those checks comes from `@slyng/types`, generated
	 * from `packages/rust/slyng-types/src/ws.rs`, so the accepted shape is
	 * whatever that file says and it is the same contract the Rust client
	 * encodes against — keep the struct honest about what clients actually
	 * send rather than loosening the check here.
	 */
	private rejectFrame(client: GatewayClient, op: number, reason: string) {
		const state = this.clients.get(client);
		this.logger.warn(
			`WS op=${op} rejected from ${state?.userId?.slice(0, 24) ?? 'unidentified'}: ${reason}`
		);
	}

	/**
	 * A list-bearing frame that lost entries to the element contract.
	 *
	 * Salvaging is the right call for frames that batch independent requests,
	 * but doing it silently would turn a client-side regression into a partial
	 * subscribe with no trace of it server-side, so any shortfall leaves a line
	 * saying how much of the frame survived.
	 */
	private noteSalvage(client: GatewayClient, op: number, field: string, list: ListField<unknown>) {
		if (list.items.length === list.offered) return;
		const state = this.clients.get(client);
		this.logger.warn(
			`WS op=${op} off-contract ${field} from ${state?.userId?.slice(0, 24) ?? 'unidentified'}: ` +
				`kept ${list.items.length} of ${list.offered}`
		);
	}

	private async handleIdentify(client: GatewayClient, data: WsIdentifyPayload) {
		const identifying = this.identify(client, data);
		const state = this.clients.get(client);
		if (state) state.identifying = identifying;
		await identifying;
		if (state?.identifying === identifying) state.identifying = undefined;
	}

	/** Never throws: whoever waits for it goes on without a user. */
	private async identify(client: GatewayClient, data: WsIdentifyPayload): Promise<void> {
		const state = this.clients.get(client);
		if (!state || !this.authService) {
			this.logger.warn(`handleIdentify bail: state=${!!state} authService=${!!this.authService}`);
			return;
		}

		try {
			const bot = await this.authService.findBot(data.token);
			const session = bot ? null : await this.authService.getSession(data.token);
			if (!bot && !session) {
				this.logger.warn(`handleIdentify: no session for token ${data.token.slice(0, 8)}...`);
				this.send(client, { op: WsOp.READY, d: { error: 'invalid_session' } });
				return;
			}

			const tokenExpiry = session && new Date(session.token_expires_at);
			if (tokenExpiry && tokenExpiry < new Date()) {
				this.logger.warn(`handleIdentify: session expired ${tokenExpiry.toISOString()}`);
				this.send(client, { op: WsOp.READY, d: { error: 'session_expired' } });
				return;
			}

			const did = (bot ?? session)?.did as string;
			state.userId = did;
			if (session) state.sessionId = data.token;
			state.botTokenId = bot?.token_id;
			state.since = new Date();
			this.logger.log(`handleIdentify OK did=${did.slice(0, 24)}...`);

			// Load the user's last explicit presence preference from the DB so
			// DND/Invisible/custom status survives a disconnect + reconnect.
			// Falls back to 'online' for first-time connections.
			const userRecord = await this.users.findOne({ did });
			const saved = userRecord as {
				preferred_status?: PresenceRecord['status'];
				custom_status?: string;
				custom_emoji?: string;
			} | null;
			const isFirstSocket = !this.userSockets.has(state.userId);
			let sockets = this.userSockets.get(state.userId);
			if (!sockets) {
				sockets = new Set();
				this.userSockets.set(state.userId, sockets);
			}
			sockets.add(client);

			// Default presence on first connection — preserves any explicit
			// status set on a prior socket (multi-tab) instead of clobbering it,
			// and restores whatever the user had saved (DND/Invisible/custom status).
			if (isFirstSocket && !this.presences.has(state.userId)) {
				const validStatuses = ['online', 'idle', 'dnd', 'invisible'] as const;
				const status: PresenceRecord['status'] =
					saved?.preferred_status &&
					(validStatuses as readonly string[]).includes(saved.preferred_status)
						? saved.preferred_status
						: 'online';
				this.presences.set(state.userId, {
					status,
					custom_status: saved?.custom_status,
					custom_emoji: saved?.custom_emoji
				});
			}

			// Snapshot of all currently-known presences for the new client
			const snapshot = Array.from(this.presences.entries()).map(([uid, p]) => ({
				user_id: uid,
				// Tell the user the truth about themselves; everyone else's invisible → offline
				status: uid === state.userId ? p.status : p.status === 'invisible' ? 'offline' : p.status,
				custom_status: p.custom_status,
				custom_emoji: p.custom_emoji
			}));

			this.send(client, {
				op: WsOp.READY,
				d: { user_id: state.userId, presences: snapshot }
			});

			if (isFirstSocket) {
				const own = this.presences.get(state.userId)!;
				this.broadcastPresenceUpdate(state.userId, own);
			}
		} catch (err) {
			this.logger.warn(`handleIdentify failed: ${describeError(err)}`);
			// Nothing is wrong with them. They come back after this, and would
			// otherwise stay connected without ever hearing of anything.
			client.close(RECONNECT, 'try again');
		}
	}

	private handleHeartbeat(client: GatewayClient) {
		const state = this.clients.get(client);
		if (state) state.lastHeartbeat = Date.now();
		this.send(client, { op: WsOp.HEARTBEAT_ACK, d: null });
	}

	/** `channelIds` arrives element-checked from the dispatch switch. */
	private async handleSubscribe(client: GatewayClient, channelIds: string[]) {
		const state = this.clients.get(client);
		if (!state?.userId) return;
		const userId = state.userId;

		// Clients send their whole topic list — the server plus every one of its
		// channels — in a single frame, and re-send it on every reconnect. The
		// channel topics are therefore authorised as a batch: one permission
		// fold per server instead of one full cascade per channel.
		//
		// Partitioned once, so `isChannelTopic` decides the split in exactly one
		// place and the loop below cannot disagree with the batch it was given.
		const channelTopics: string[] = [];
		const otherTopics: string[] = [];
		for (const id of channelIds) {
			(isChannelTopic(id) ? channelTopics : otherTopics).push(id);
		}

		const readable = await this.readableChannelTopics(userId, channelTopics);
		for (const id of channelTopics) {
			if (readable.has(id)) state.subscribedChannels.add(id);
		}
		for (const id of otherTopics) {
			// The server topic, and any future topic type: each resolves its own
			// server and passes when none applies.
			if (await this.canSubscribeToNonChannelTopic(userId, id)) {
				state.subscribedChannels.add(id);
			}
		}
		const granted = channelIds.filter((id) => state.subscribedChannels.has(id));
		this.send(client, { op: WsOp.SUBSCRIBED, d: { channel_ids: granted } });
	}

	/** `channelIds` arrives element-checked from the dispatch switch. */
	private handleUnsubscribe(client: GatewayClient, channelIds: string[]) {
		const state = this.clients.get(client);
		if (!state) return;
		for (const id of channelIds) {
			state.subscribedChannels.delete(id);
		}
	}

	/**
	 * Batched authorisation for the `channel:` topics of a SUBSCRIBE frame, and
	 * the only thing that answers them.
	 *
	 * The failure *granularity* differs from the per-id loop this replaced: that
	 * caught per id, so a fault denied one topic. Here a fault inside
	 * `canReadChannels` denies only its own server's channels, but one escaping
	 * it — in practice the initial row read — denies every channel topic in the
	 * frame. Fail-closed in all three cases, including the one where the
	 * provider is missing: `assertDependencies` has already logged that at
	 * boot, and a gateway that cannot authorise must not subscribe anyone.
	 */
	private async readableChannelTopics(userId: string, topicIds: string[]): Promise<Set<string>> {
		if (!this.memberAccess) return new Set();
		if (!topicIds.length) return new Set();
		try {
			return await this.memberAccess.canReadChannels(userId, topicIds);
		} catch (err) {
			// `err instanceof Error ? … : String(err)`, not `(err as Error).message`:
			// a thrown `null` makes the latter raise inside the catch, which
			// escapes the one function whose whole contract is that nothing does.
			this.logger.warn(`Channel topic authorisation failed: ${describeError(err)}`);
			return new Set();
		}
	}

	/**
	 * Authorisation for the topics that are not channels — the server topic the
	 * layout subscribes to for server-wide events, and any future topic type.
	 * The subscribing user must be a member of the resolved server and not
	 * banned; a topic that resolves to no server passes, so a new topic type
	 * does not require a guard update.
	 *
	 * Deliberately has no `channel:` case — `handleSubscribe` partitions those
	 * off and answers the whole batch through `readableChannelTopics`. Adding
	 * one back would be a second answer to a question that already has one.
	 */
	private async canSubscribeToNonChannelTopic(userId: string, topicId: string): Promise<boolean> {
		if (!this.memberAccess) return false;
		try {
			const serverId = await this.memberAccess.resolveServerId(topicId);
			if (!serverId) return true;
			return await this.memberAccess.isAllowed(userId, serverId);
		} catch {
			return false;
		}
	}

	/** Somebody isn't in a server anymore. Without `user_id` the server itself is gone. */
	readonly leftServer = new Subject<{ server_id: string; user_id?: string }>();

	/**
	 * Drop every server + channel topic for `userId`'s sockets and evict them
	 * from any voice channel they're in within this server. Called right after
	 * a kick / ban so the victim stops receiving events immediately.
	 */
	async evictUserFromServer(userId: string, serverId: string, channelIds: string[]): Promise<void> {
		if (serverId) this.leftServer.next({ server_id: serverId, user_id: userId });
		const topicSet = new Set<string>([serverId, ...channelIds]);
		const sockets = this.userSockets.get(userId);
		if (sockets) {
			for (const sock of sockets) {
				const state = this.clients.get(sock);
				if (!state) continue;
				for (const id of topicSet) state.subscribedChannels.delete(id);
			}
		}

		await this.evictFromCall(userId, serverId, channelIds);
	}

	/** The same for one group they were taken out of. */
	async evictUserFromGroup(userId: string, channelId: string): Promise<void> {
		await this.evictUserFromServer(userId, '', [channelId]);
	}

	/** Ends their part in a direct call, while they keep the conversation. */
	async hangUp(userId: string, channelId: string): Promise<void> {
		await this.evictFromCall(userId, '', [channelId]);
	}

	/**
	 * Who is in a call. A server's members all follow its topic; a direct or
	 * group call has no server, so each participant is told.
	 */
	private async announceCall(
		call: { server_id: string; channel_id: string },
		d: Record<string, unknown>,
		excludeUserId?: string
	): Promise<void> {
		const event = { op: WsOp.VOICE_STATE_UPDATE_BROADCAST, d };
		if (call.server_id) return this.broadcastToChannel(call.server_id, event, excludeUserId);
		for (const did of (await this.memberAccess?.participantsOf(call.channel_id)) ?? []) {
			if (did !== excludeUserId) {
				this.emitToUser(did, { ...event, d: { ...d, direct: true } });
			}
		}
	}

	/** Out of these calls, or all they are in, and everyone hears which. */
	private async leaveCalls(
		userId: string,
		which: { channelIds?: string[]; by?: object } = {}
	): Promise<VoiceState[]> {
		const left = (await this.voiceService?.leave(userId, which)) ?? [];
		await this.announceLeft(left);
		return left;
	}

	private async announceLeft(left: VoiceState[]): Promise<void> {
		for (const { user_id, server_id, channel_id } of left) {
			const d = { user_id, channel_id, action: 'leave' };
			await this.announceCall({ server_id, channel_id }, d);
		}
		// Apps from before bots could be in several calls take them out of all
		// lists now, and with that from the picture someone is watching.
		const servers = new Set(left.map((s) => s.server_id));
		for (const state of left[0] ? (this.voiceService?.getUserStates(left[0].user_id) ?? []) : []) {
			if (servers.has(state.server_id)) await this.announceCall(state, stateUpdate(state));
		}
	}

	/** A moderator muted or deafened someone, or undid it. Everyone is told, them included. */
	async moderateCall(userId: string, serverId: string): Promise<void> {
		const states = this.voiceService?.getUserStates(userId) ?? [];
		for (const { server_id, channel_id } of states) {
			if (server_id !== serverId) continue;
			const rights = await this.memberAccess?.callRights(userId, channel_id);
			if (!rights) continue;
			await this.livekit?.setRights(channel_id, userId, rights);
			const updated = this.voiceService?.setModerated(userId, channel_id, {
				server_mute: rights.muted,
				server_deaf: rights.deafened
			});
			if (updated) await this.announceCall(updated, stateUpdate(updated));
		}
	}

	/**
	 * Take someone out of these calls, whichever they are in, and no others.
	 * Both halves matter: clearing the voice state updates the member lists, and
	 * removing them from the LiveKit room is what actually stops the audio.
	 */
	async evictFromCall(userId: string, serverId: string, channelIds: string[]): Promise<void> {
		const left = (await this.voiceService?.leave(userId, { channelIds })) ?? [];
		const known = new Set(left.map((s) => s.channel_id));
		for (const id of known) await this.livekit?.removeParticipant(id, userId);
		await this.announceLeft(left);
		// Someone can hold a token and join without ever telling us.
		await this.livekit?.removeFromCalls(
			userId,
			channelIds.filter((id) => !known.has(id))
		);
	}

	/**
	 * `profiles` arrives element-checked from the dispatch switch — the
	 * `Array.isArray` guard this used to carry now lives there, where a
	 * non-array is rejected instead of quietly no-op'd.
	 */
	private handleWatchProfiles(client: GatewayClient, profiles: WsWatchProfileEntry[]) {
		if (!this.profileWatcher) return;
		this.profileWatcher.register(client, profiles);
	}

	/** `undefined` drops every watch on this socket; a list drops just those. */
	private handleUnwatchProfiles(client: GatewayClient, dids: string[] | undefined) {
		if (!this.profileWatcher) return;
		this.profileWatcher.unregister(client, dids);
	}

	private async handleTypingStart(client: GatewayClient, data: WsTypingStartPayload) {
		const state = this.clients.get(client);
		if (!state?.userId) return;
		// Subscribing is where access is checked, so typing rides on it.
		if (!state.subscribedChannels.has(data.channel_id)) return;
		if (await this.memberAccess?.isPending(data.channel_id)) return;

		this.broadcastToChannel(
			data.channel_id,
			{
				op: WsOp.TYPING_START_BROADCAST,
				d: { channel_id: data.channel_id, user_id: state.userId }
			},
			state.userId
		); // exclude sender
	}

	private async handlePresenceUpdate(client: GatewayClient, data: WsPresenceUpdatePayload) {
		const state = this.clients.get(client);
		if (!state?.userId) {
			this.logger.warn(`handlePresenceUpdate bail: not authenticated`);
			return;
		}
		this.logger.log(
			`handlePresenceUpdate did=${state.userId.slice(0, 24)} data=${JSON.stringify(data)}`
		);

		const valid = ['online', 'idle', 'dnd', 'invisible'] as const;
		const current = this.presences.get(state.userId) ?? { status: 'online' as const };
		const next: PresenceRecord = {
			status: (valid as readonly string[]).includes(data.status ?? '')
				? (data.status as PresenceRecord['status'])
				: current.status,
			custom_status:
				data.custom_status === undefined ? current.custom_status : data.custom_status || undefined,
			custom_emoji:
				data.custom_emoji === undefined ? current.custom_emoji : data.custom_emoji || undefined
		};
		this.presences.set(state.userId, next);
		this.broadcastPresenceUpdate(state.userId, next);

		// Persist so status + custom message survive disconnect. Auto-idle is
		// transient, so don't touch preferred_status when the incoming change
		// is 'idle'. Custom status/emoji always persist (they're user input).
		const userRecord = await this.users.findOne({ did: state.userId });
		if (userRecord) {
			const patch: Record<string, unknown> = {
				custom_status: next.custom_status ?? null,
				custom_emoji: next.custom_emoji ?? null,
				updated_at: new Date()
			};
			if (next.status !== 'idle') patch.preferred_status = next.status;
			await this.users.merge(userRecord.id, patch);
		}
	}

	// ── Voice handlers ──

	/**
	 * Op 7. The audio/video flags are a patch, not a snapshot — see
	 * `WsVoiceStateUpdatePayload` in `packages/rust/slyng-types/src/ws.rs`
	 * for the four shapes the voice engines send. `channel_id` carries the
	 * join-vs-leave decision: a channel id joins or updates, an explicit
	 * `null` (which is what both engines send on leave) leaves.
	 *
	 * The key itself is never absent by the time we get here — the schema
	 * requires it, so a frame that forgot it is rejected upstream rather
	 * than falling through to the leave branch and yanking someone out of
	 * a call they never asked to leave.
	 *
	 * The leave test is `=== null`, not `!data.channel_id`, and the
	 * difference is the whole point of typing the field `string | null`.
	 * Truthiness reads `''` as a leave, so a frame carrying a blank id —
	 * which no send site produces, but which the schema cannot rule out —
	 * would silently disconnect the sender from voice. Against an exact
	 * null it falls through to the join path instead, where
	 * `VoiceService.join` throws `NotFoundException` before it mutates any
	 * state. Broken input fails loudly and changes nothing, rather than
	 * quietly doing the one thing the user didn't ask for.
	 *
	 * A bot can be in several calls, and says so with `in_call`. Whether it is a
	 * bot comes from the token of this connection, never from the frame.
	 */
	/** Joining waits for the database, and a goodbye right after it has to wait for that. */
	private inTurn(client: GatewayClient, run: () => Promise<void>): Promise<void> {
		const turn = (this.voiceTurns.get(client) ?? Promise.resolve()).then(run);
		this.voiceTurns.set(
			client,
			turn.catch(() => {})
		);
		return turn;
	}

	private async handleVoiceStateUpdate(client: GatewayClient, data: WsVoiceStateUpdatePayload) {
		const state = this.clients.get(client);
		if (!state?.userId || !this.voiceService) return;

		const isBot = !!state.botTokenId;
		const caller = this.callers.get(state.userId);
		const isInOtherWindow = !isBot && !!caller && caller !== client && this.clients.has(caller);
		// A window that lost its call to another one says goodbye as well, and
		// that the camera is off. Neither is about the call they are in now.
		const isJoin = data.self_mute !== undefined || data.self_deaf !== undefined;
		if (isInOtherWindow && (data.channel_id === null || !isJoin)) return;
		if (data.channel_id === null || (isBot && data.in_call === false)) {
			// Broadcast to server topic so all server members see it (not just voice participants)
			await this.leaveCalls(state.userId, {
				channelIds: data.channel_id === null ? undefined : [data.channel_id],
				by: isBot ? client : undefined
			});
			return;
		}

		// Check if user is already in this channel AND this is explicitly a state
		// update (has video flags). Plain join messages (self_mute + self_deaf only)
		// must always go through the full join path to handle tab-reload races
		// where the old socket hasn't disconnected yet.
		const isVideoStateUpdate = data.has_camera !== undefined || data.has_screen !== undefined;
		const existingState = this.voiceService.getState(state.userId, data.channel_id);
		if (existingState && isVideoStateUpdate) {
			// The newest connection that speaks for a bot's call keeps it.
			if (isBot) this.voiceService.handOver(existingState, client);
			// State update (mute/deaf/camera/screen toggle)
			if (data.self_mute !== undefined || data.self_deaf !== undefined) {
				await this.voiceService.updateState(
					state.userId,
					data.channel_id,
					data.self_mute ?? existingState.self_mute,
					data.self_deaf ?? existingState.self_deaf
				);
			}
			if (data.has_camera !== undefined || data.has_screen !== undefined) {
				this.voiceService.updateVideoState(
					state.userId,
					data.channel_id,
					data.has_camera ?? existingState.has_camera,
					data.has_screen ?? existingState.has_screen
				);
			}
			// Unless they left while that was saved.
			const updated = this.voiceService.getState(state.userId, data.channel_id);
			if (updated) await this.announceCall(updated, stateUpdate(updated), state.userId);
			return;
		}

		// Joining subscribes this socket to the channel and its server, so it
		// has to pass the same check as asking for a call token.
		const rights = await this.memberAccess?.callRights(state.userId, data.channel_id);
		if (!rights) {
			this.logger.warn(`Voice join denied did=${state.userId.slice(0, 24)}`);
			return;
		}

		// Gone in the meantime, and nothing would end the call later.
		if (!this.clients.has(client)) return;

		// Join voice channel
		const joined = await this.voiceService
			.join(
				state.userId,
				data.channel_id,
				'',
				{
					self_mute: data.self_mute ?? false,
					self_deaf: data.self_deaf ?? false,
					has_camera: data.has_camera ?? false,
					has_screen: data.has_screen ?? false,
					server_mute: rights.muted,
					server_deaf: rights.deafened
				},
				isBot ? { by: client, beside: data.in_call === true } : undefined
			)
			.catch(async (err) => {
				if (!(err instanceof TooManyCalls)) throw err;
				// The way in was refused already, so this one didn't ask for it.
				this.logger.warn(`Voice join denied did=${state.userId?.slice(0, 24)}: ${err.message}`);
				await this.livekit?.removeFromCalls(state.userId!, [data.channel_id!]);
				return null;
			});
		if (!joined) return;
		const { state: voiceState, left } = joined;
		if (!isBot) this.callers.set(state.userId, client);
		await this.announceLeft(left);
		// The other window doesn't know, and would go on listening there.
		if (isInOtherWindow && left.length) {
			const ids = left.map((s) => s.channel_id);
			await this.livekit?.removeFromCalls(state.userId, ids);
		}
		const isOnly = this.voiceService.getUserStates(state.userId).length === 1;
		// Their call token may be from before the last change.
		void this.livekit?.setRights(data.channel_id, state.userId, rights);

		// Auto-subscribe to voice channel (for signaling) and server topic (for state broadcasts)
		state.subscribedChannels.add(data.channel_id);
		if (voiceState.server_id) state.subscribedChannels.add(voiceState.server_id);

		await this.announceCall(
			voiceState,
			{
				user_id: state.userId,
				channel_id: data.channel_id,
				self_mute: voiceState.self_mute,
				self_deaf: voiceState.self_deaf,
				server_mute: voiceState.server_mute,
				server_deaf: voiceState.server_deaf,
				has_camera: voiceState.has_camera,
				has_screen: voiceState.has_screen,
				// Apps from before 1.4 take a join to mean leaving every other call,
				// so a bot's further ones come as an update, which they add.
				action: isOnly ? 'join' : 'state_update',
				joined: true,
				/** First one in: this is where a direct call rings. */
				started: this.voiceService.getChannelUsers(data.channel_id).length === 1
			},
			state.userId
		);

		// Send list of current channel users to the joiner
		const channelUsers = this.voiceService.getChannelUsers(data.channel_id);
		this.send(client, {
			op: WsOp.VOICE_STATE_UPDATE_BROADCAST,
			d: {
				channel_id: data.channel_id,
				users: channelUsers.map((u) => ({
					user_id: u.user_id,
					self_mute: u.self_mute,
					self_deaf: u.self_deaf,
					server_mute: u.server_mute,
					server_deaf: u.server_deaf,
					has_camera: u.has_camera,
					has_screen: u.has_screen
				})),
				action: 'channel_users'
			}
		});
	}

	// ── Public methods for REST controllers to emit events ──

	emitToChannel(channelId: string, event: { op: number; d: unknown }) {
		this.broadcastToChannel(channelId, event);
	}

	/**
	 * Broadcast to anyone subscribed to the server topic (i.e. anyone currently
	 * viewing the server). Channel create/update/delete events use this so that
	 * sidebars stay in sync without requiring the new channel id to already be
	 * subscribed.
	 */
	emitToServer(serverId: string, event: { op: number; d: unknown }) {
		this.broadcastToChannel(serverId, event);
		this.serverEvents.next({ serverId, event });
		if (CHANGES_ACCESS.has(event.op)) this.recheckCallsSoon(serverId);
	}

	/** Whether anything this account is signed in with is connected right now. */
	isOnline(userId: string): boolean {
		return [...(this.userSockets.get(userId) ?? [])].some((client) =>
			'deliver' in client ? client.open && !client.waiting : client.readyState === WebSocket.OPEN
		);
	}

	/** How many programs are signed in as a bot, and since when one always was. */
	connectionsOf(did: string): { count: number; since: Date | null } {
		const states = [...(this.userSockets.get(did) ?? [])].flatMap(
			(client) => this.clients.get(client)?.since ?? []
		);
		states.sort((a, b) => a.getTime() - b.getTime());
		return { count: states.length, since: states[0] ?? null };
	}

	/**
	 * Tell every connected client that the given user's profile/stories hash
	 * has changed — they should invalidate their cache and re-fetch.
	 */
	broadcastProfileUpdate(did: string) {
		this.emitToEveryone({ op: WsOp.PROFILE_UPDATE, d: { did } });
	}

	/** To everyone who is connected. */
	emitToEveryone(event: { op: number; d: unknown }) {
		for (const [ws, state] of this.clients) {
			if (state.userId) this.send(ws, event);
		}
	}

	/**
	 * Tell someone's other devices they are signed out, and hang up on them.
	 * A socket is only checked when it identifies, so without this an ended
	 * session would keep receiving messages until it next reconnected.
	 */
	endSessions(userId: string, reason: string, ...keep: (string | undefined)[]): void {
		const ending = [...this.clients].filter(
			([, state]) => state.userId === userId && !keep.includes(state.sessionId ?? '')
		);
		for (const [ws] of ending) {
			this.send(ws, { op: WsOp.SESSION_ENDED, d: { reason } });
			ws.close(4001, 'session ended');
		}
	}

	/**
	 * After roles, permissions or channels changed: whoever could not join a
	 * call any more doesn't get to stay in it, and whoever may speak now, or no
	 * longer, can or can't from here on. Asks LiveKit, since a call can be
	 * joined without telling us.
	 */
	private async recheckCalls(serverId: string): Promise<void> {
		const channelIds = (await this.memberAccess?.channelsOf(serverId)) ?? [];
		for (const [channelId, people] of (await this.livekit?.peopleIn(channelIds)) ?? []) {
			for (const person of people) {
				const did = person.identity;
				const rights = await this.memberAccess?.callRights(did, channelId);
				if (!rights) await this.evictFromCall(did, serverId, [channelId]);
				else if (!this.livekit?.hasRights(person, rights)) {
					await this.livekit?.setRights(channelId, did, rights);
				}
			}
		}
	}

	private recheckCallsSoon(serverId: string): void {
		if (this.callChecks.has(serverId)) return;
		const timer = setTimeout(() => {
			this.callChecks.delete(serverId);
			this.recheckCalls(serverId).catch((err) =>
				this.logger.error(`Could not recheck the calls of a server: ${describeError(err)}`)
			);
		}, 1_000);
		timer.unref();
		this.callChecks.set(serverId, timer);
	}

	/** Cut off whatever is signed in with this one bot token, calls included. */
	async endBotToken(did: string, tokenId: string, reason: string): Promise<void> {
		for (const [client, state] of [...this.clients]) {
			if (state.botTokenId !== tokenId) continue;
			this.send(client, { op: WsOp.SESSION_ENDED, d: { reason } });
			client.close(4001, 'session ended');
		}
		// Whichever token it joined with: one that is still good can join again.
		await this.leaveAllCalls(did);
	}

	/**
	 * The time of a replaced token is over. What goes on with the new one stays as it is,
	 * its calls too.
	 */
	async letBotTokenEnd(did: string, tokenId: string, reason: string): Promise<void> {
		const own = [...this.clients].filter(([, state]) => state.botTokenId === tokenId);
		const others = [...this.clients.values()].some(
			(state) => state.userId === did && state.botTokenId !== tokenId
		);
		if (!others) return this.endBotToken(did, tokenId, reason);
		for (const [client] of own) {
			const left = await this.leaveCalls(did, { by: client });
			for (const { channel_id } of left) await this.livekit?.removeParticipant(channel_id, did);
			this.send(client, { op: WsOp.SESSION_ENDED, d: { reason } });
			client.close(4001, 'session ended');
		}
	}

	async leaveAllCalls(did: string): Promise<void> {
		const left = await this.leaveCalls(did);
		for (const { channel_id } of left) await this.livekit?.removeParticipant(channel_id, did);
		await this.livekit?.removeFromCalls(did);
	}

	/**
	 * Someone has a new ID. Everybody's app goes on with that one, and their own
	 * devices connect again, so that nothing they do still says the older one.
	 */
	async changeIdentity(from: string, to: string): Promise<void> {
		const own: GatewayClient[] = [];
		for (const [client, state] of this.clients) {
			if (state.userId !== from) continue;
			state.userId = to;
			own.push(client);
		}
		for (const map of [this.userSockets, this.presences] as Map<string, unknown>[]) {
			if (!map.has(from)) continue;
			map.set(to, map.get(from));
			map.delete(from);
		}
		// Before the others hear of the new ID: they know the call by the older one.
		await this.leaveCalls(from);

		const d: IdentityChanged = { from, to };
		for (const [client, state] of this.clients) {
			if (state.userId) this.send(client, { op: WsOp.IDENTITY_CHANGED, d });
		}
		for (const client of own) client.close(RECONNECT, 'your ID changed');
		await this.livekit?.removeFromCalls(from);
	}

	emitToUser(userId: string, event: { op: number; d: unknown }) {
		const sockets = this.userSockets.get(this.aliases?.current(userId) ?? userId);
		if (!sockets) return;
		for (const ws of sockets) {
			this.send(ws, event);
		}
	}

	/**
	 * Return the distinct set of user IDs currently subscribed to the given
	 * channel topic. Used by services that need to target privileged viewers
	 * (e.g. follow-up un-masked broadcast of soft-deleted messages to users
	 * holding `VIEW_REMOVED_MESSAGES`).
	 */
	getChannelSubscribers(channelId: string): Set<string> {
		const out = new Set<string>();
		for (const [, state] of this.clients) {
			if (state.userId && state.subscribedChannels.has(channelId)) {
				out.add(state.userId);
			}
		}
		return out;
	}

	// ── Internal helpers ──

	private broadcastToChannel(
		channelId: string,
		event: { op: number; d: unknown },
		excludeUserId?: string
	) {
		for (const [ws, state] of this.clients) {
			if (state.subscribedChannels.has(channelId) && state.userId !== excludeUserId) {
				this.send(ws, event);
			}
		}
	}

	private broadcastPresenceUpdate(
		userId: string,
		presence: PresenceRecord | { status: 'offline' }
	) {
		this.logger.log(
			`broadcastPresenceUpdate did=${userId.slice(0, 24)} status=${presence.status} recipients=${this.clients.size}`
		);

		const isOffline = (presence as { status: string }).status === 'offline';
		const isInvisible = (presence as PresenceRecord).status === 'invisible';

		// Public payload — invisible appears as offline to others, no custom status
		const publicPayload =
			isOffline || isInvisible
				? { user_id: userId, status: 'offline' as const }
				: {
						user_id: userId,
						status: (presence as PresenceRecord).status,
						custom_status: (presence as PresenceRecord).custom_status,
						custom_emoji: (presence as PresenceRecord).custom_emoji
					};

		// Self-payload — show the user their real status
		const selfPayload = isOffline
			? { user_id: userId, status: 'offline' as const }
			: {
					user_id: userId,
					status: (presence as PresenceRecord).status,
					custom_status: (presence as PresenceRecord).custom_status,
					custom_emoji: (presence as PresenceRecord).custom_emoji
				};

		for (const [ws, state] of this.clients) {
			if (!state.userId) continue;
			const payload = state.userId === userId ? selfPayload : publicPayload;
			this.send(ws, { op: WsOp.PRESENCE_UPDATE_BROADCAST, d: payload });
		}
	}

	private send(client: GatewayClient, event: { op: number; d: unknown }) {
		const via_bot = signedBy().via_bot;
		// Next to the event, as what is in it may be about somebody else's message. Who
		// removed a message is for moderators alone, and they get an update instead.
		const data = via_bot && event.op !== WsOp.MESSAGE_DELETE ? { ...event, via_bot } : event;
		if ('deliver' in client) {
			if (client.open) client.deliver(serializeForWire(data) as { op: number; d: unknown });
			return;
		}
		if (client.readyState !== WebSocket.OPEN) return;
		client.send(JSON.stringify(serializeForWire(data)));
	}
}
