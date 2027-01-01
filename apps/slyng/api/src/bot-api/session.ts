import { randomBytes } from 'node:crypto';
import type { ServerDuplexStream } from '@grpc/grpc-js';
import { WsOp } from '@slyng/types';
import type { AuthedRequest } from '../auth/authed-request';
import type { ChatGateway } from '../gateway/chat.gateway';
import { RECONNECT, type EventStream } from '../gateway/connection';
import type { SightService } from './sight.service';
import { list, toInteraction, toRole, type Fields } from './wire';

export type BotStream = ServerDuplexStream<Fields, Buffer>;
type GatewayEvent = { op: number; d: unknown; via_bot?: string };

/** How long a dropped connection can still be picked up again. */
export const RESUME_MS = 2 * 60_000;
export const MAX_KEPT_EVENTS = 2_000;
const LAST_WORDS_MS = 5_000;
const MAX_KEPT_BYTES = 4 * 1024 * 1024;

/** Everything here can change what the bot may read on the server it names. */
const CHANGES_ACCESS: ReadonlySet<number> = new Set([
	WsOp.CHANNEL_CREATE,
	WsOp.CHANNEL_UPDATE,
	WsOp.CHANNEL_DELETE,
	WsOp.ROLE_CREATE,
	WsOp.ROLE_UPDATE,
	WsOp.ROLE_DELETE,
	WsOp.PERMISSION_OVERRIDE_UPDATE,
	WsOp.SERVER_UPDATE,
	WsOp.SERVER_DELETE
]);
const CHANGES_CONVERSATIONS: ReadonlySet<number> = new Set([
	WsOp.DM_CHANNEL_CREATE,
	WsOp.DM_REQUEST_UPDATE,
	WsOp.GROUP_UPDATE
]);
/** The kinds that go out as they are, once the bot may see their channel. */
const IN_CHANNEL: Record<number, string> = {
	[WsOp.MESSAGE_CREATE]: 'message_create',
	[WsOp.MESSAGE_UPDATE]: 'message_update',
	[WsOp.REACTION_ADD]: 'reaction_add',
	[WsOp.REACTION_REMOVE]: 'reaction_remove',
	[WsOp.PIN_ADD]: 'pin_add',
	[WsOp.PIN_REMOVE]: 'pin_remove',
	[WsOp.TYPING_START_BROADCAST]: 'typing_start'
};
/** The same for those that only concern a server. */
const IN_SERVER: Record<number, string> = {
	[WsOp.SERVER_UPDATE]: 'server_update',
	[WsOp.CATEGORY_CREATE]: 'category_create',
	[WsOp.CATEGORY_UPDATE]: 'category_update',
	[WsOp.CATEGORY_DELETE]: 'category_delete',
	[WsOp.ROLE_DELETE]: 'role_delete',
	[WsOp.INVITE_UPDATE]: 'invites_update',
	[WsOp.SERVER_EMOJI_UPDATE]: 'emojis_update',
	[WsOp.PERMISSION_OVERRIDE_UPDATE]: 'overrides_update'
};
const HANDLED: ReadonlySet<number> = new Set([
	...CHANGES_ACCESS,
	...CHANGES_CONVERSATIONS,
	...[...Object.keys(IN_CHANNEL), ...Object.keys(IN_SERVER)].map(Number),
	WsOp.MESSAGE_DELETE,
	WsOp.POLL_UPDATE,
	WsOp.THREAD_UPDATE,
	WsOp.MEMBER_UPDATE,
	WsOp.MEMBER_REMOVE,
	WsOp.PRESENCE_UPDATE_BROADCAST,
	WsOp.PROFILE_UPDATE,
	WsOp.VOICE_STATE_UPDATE_BROADCAST,
	WsOp.INTERACTION_CREATE,
	WsOp.IDENTITY_CHANGED,
	WsOp.GRANT_UPDATE
]);
const CONVERSATIONS = 'conversations';

export interface SessionOptions {
	did: string;
	tokenId: string;
	/** The bot itself, for `Ready`. */
	me: Fields;
	environment: Fields;
	gateway: ChatGateway;
	sight: SightService;
	encode: (frame: object) => Buffer;
	/** Called once, when nothing can bring it back. */
	onGone: (session: BotSession) => void;
	onError: (err: unknown) => void;
}

/**
 * One bot connected over gRPC. To the gateway it is a client like any socket.
 * It outlives its stream for a moment, collecting events, so that a bot can
 * drop out briefly and miss nothing.
 *
 * Events are worked through one at a time. When one changes what the bot may
 * read, the rest wait until that is known, so nothing slips out in between.
 */
export class BotSession implements EventStream {
	readonly id = randomBytes(16).toString('hex');
	readonly did: string;
	readonly tokenId: string;

	private stream: BotStream | null;
	private closed = false;
	private started = false;
	private droppedTimer?: NodeJS.Timeout;
	private endReason?: string;

	// Sent, or waiting to be.
	private sequence = 0;
	private written = 0;
	private blocked = false;
	private readonly kept: { sequence: number; at: number; bytes: Buffer }[] = [];
	private keptBytes = 0;

	// Received, and not yet looked at.
	private readonly queue: { event: GatewayEvent; at: number }[] = [];
	private received = 0;
	/** The bot that caused the event being handled for someone. */
	private via?: string;
	private working = false;
	/** Server → how far `received` was when its channels were last read. */
	private readonly fresh = new Map<string, number>();

	// What it can see.
	/** Channel or thread → its server, or null for a direct message. */
	private readonly channels = new Map<string, string | null>();
	/** Server → its members. */
	private readonly people = new Map<string, Set<string>>();
	private readonly friends = new Map<string, string[]>();
	/** Who is in a call: their channels, and the server of each. */
	private readonly calls = new Map<string, Map<string, string | null>>();

	private ready?: (reply: { presences?: unknown; error?: string }) => void;
	private readonly subscribing: (() => void)[] = [];

	constructor(
		stream: BotStream,
		private readonly options: SessionOptions
	) {
		this.did = options.did;
		this.tokenId = options.tokenId;
		this.stream = stream;
		this.listen(stream);
	}

	get open(): boolean {
		return !this.closed;
	}
	get waiting(): boolean {
		return !this.stream;
	}

	// ── Starting ────────────────────────────────────────────────────────────

	/** Signs in like a socket, then tells the bot all it can see. */
	async start(authorization: string): Promise<boolean> {
		const { gateway, sight } = this.options;
		await gateway.handleConnection(this, { headers: {} } as AuthedRequest);
		const signedIn = new Promise<{ presences?: unknown; error?: string }>((done) => {
			this.ready = done;
		});
		gateway.handleMessage(this, { op: WsOp.IDENTIFY, d: { token: authorization } });
		const { presences, error } = await signedIn;
		if (error || this.closed) return false;

		// Servers first, so that a change made while reading them is noticed.
		const serverIds = await sight.serversOf(this.did);
		await this.subscribe(serverIds);
		this.fresh.set(CONVERSATIONS, this.received);
		const servers: Fields[] = [];
		const channels: Fields[] = [];
		for (const serverId of serverIds) {
			this.fresh.set(serverId, this.received);
			const seen = await sight.server(this.did, serverId);
			if (!seen) continue;
			this.people.set(serverId, new Set(await sight.peopleIn(serverId)));
			for (const channel of seen.channels) this.channels.set(channel.id as string, serverId);
			servers.push(seen.server);
			channels.push(...seen.channels);
		}
		for (const conversation of await sight.conversations(this.did)) {
			this.meet(conversation);
			channels.push(conversation);
		}
		await this.subscribe([...this.channels.keys()]);
		if (this.closed) return false;

		const states = serverIds
			.flatMap((id) => sight.callsIn(id))
			.filter((state) => this.channels.has(state.channel_id as string));
		for (const state of states) {
			this.inCall(state.user_id as string, state.channel_id as string, state.server_id as string);
		}
		this.emit({
			ready: {
				session_id: this.id,
				user: this.options.me,
				servers,
				channels: channels.filter(isCurrent),
				presences: list(presences).filter((p) => this.knows(p.user_id)),
				voice_states: states,
				environment: this.options.environment
			}
		});
		this.started = true;
		void this.work();
		return true;
	}

	/** Waits until the gateway sends these. It checks each one again itself. */
	private async subscribe(ids: string[]): Promise<void> {
		if (!ids.length || this.closed) return;
		const done = new Promise<void>((resolve) => this.subscribing.push(resolve));
		this.options.gateway.handleMessage(this, { op: WsOp.SUBSCRIBE, d: { channel_ids: ids } });
		await done;
	}

	private unsubscribe(ids: string[]): void {
		if (!ids.length) return;
		this.options.gateway.handleMessage(this, { op: WsOp.UNSUBSCRIBE, d: { channel_ids: ids } });
	}

	// ── Coming and going ────────────────────────────────────────────────────

	/** Carries on over a new stream, if nothing after `last` is lost yet. */
	resume(stream: BotStream, last: number): boolean {
		const oldest = this.kept[0]?.sequence ?? this.sequence + 1;
		if (this.closed || !this.started || last > this.sequence || last < oldest - 1) return false;
		const old = this.stream;
		this.stream = stream;
		clearTimeout(this.droppedTimer);
		old?.end();
		this.listen(stream);
		this.written = last;
		this.blocked = false;
		this.tell({ resumed: {} });
		this.pump();
		return true;
	}

	/** False once another stream has taken over. */
	isOn(stream: BotStream): boolean {
		return this.stream === stream;
	}

	/** This stream is gone. The session waits for another. */
	drop(stream: BotStream): void {
		if (this.stream !== stream || this.closed) return;
		this.stream = null;
		if (!this.started) return this.end();
		this.droppedTimer = setTimeout(() => this.end(), RESUME_MS);
		this.droppedTimer.unref();
	}

	/** Hangs up, with word of why. It can only be resumed if `keep` is set. */
	hangUp(reason: string, { reconnect = true, keep = false } = {}): void {
		const stream = this.stream;
		if (!stream) return keep ? undefined : this.end();
		this.tell({ disconnected: { reason, reconnect } }, true);
		if (keep) this.drop(stream);
		else this.end();
		stream.end();
		// Whoever doesn't read doesn't get to keep the connection either.
		setTimeout(() => stream.destroy(), LAST_WORDS_MS).unref();
	}

	/** From the gateway: the token was revoked, the bot is gone, or it has a new ID. */
	close(code: number, reason: string): void {
		this.hangUp(this.endReason ?? reason, { reconnect: code === RECONNECT });
	}

	/** For good. */
	end(): void {
		if (this.closed) return;
		this.closed = true;
		clearTimeout(this.droppedTimer);
		this.stream = null;
		this.queue.length = 0;
		this.kept.length = 0;
		this.ready?.({ error: 'closed' });
		for (const resolve of this.subscribing.splice(0)) resolve();
		this.options.gateway.handleDisconnect(this).catch(this.options.onError);
		this.options.onGone(this);
	}

	// ── Out to the bot ──────────────────────────────────────────────────────

	private listen(stream: BotStream): void {
		stream.on('drain', () => {
			if (this.stream !== stream) return;
			this.blocked = false;
			this.pump();
		});
	}

	/** Outside the count. Skipped while the bot isn't keeping up, unless it's the last thing. */
	tell(event: Fields, last = false): void {
		if (this.stream && (last || !this.blocked)) {
			this.blocked = !this.stream.write(this.options.encode({ sequence: 0, ...event }));
		}
	}

	private emit(event: Fields): void {
		if (this.closed) return;
		const sequence = this.sequence + 1;
		let bytes: Buffer;
		try {
			bytes = this.options.encode({ sequence, ...event, ...(this.via && { via_bot: this.via }) });
		} catch (err) {
			// One odd record shouldn't cost the bot its connection, over and over.
			this.options.onError(err);
			return;
		}
		this.sequence = sequence;
		this.kept.push({ sequence, at: Date.now(), bytes });
		this.keptBytes += bytes.length;
		this.pump();
		this.trim();
	}

	/** The kept events double as the outbox, so a slow reader can't pile up more. */
	private pump(): void {
		while (this.stream && !this.blocked && this.kept.length) {
			const next = this.kept[this.written + 1 - this.kept[0].sequence];
			if (!next) return;
			this.written = next.sequence;
			this.blocked = !this.stream.write(next.bytes);
		}
	}

	private trim(): void {
		const stale = Date.now() - RESUME_MS;
		while (
			this.kept.length > 1 &&
			(this.kept.length > MAX_KEPT_EVENTS ||
				this.keptBytes > MAX_KEPT_BYTES ||
				this.kept[0].at < stale)
		) {
			const [gone] = this.kept.splice(0, 1);
			this.keptBytes -= gone.bytes.length;
			if (this.stream && gone.sequence > this.written) {
				return this.hangUp('The bot reads its events too slowly');
			}
		}
	}

	// ── In from the gateway ─────────────────────────────────────────────────

	deliver(event: GatewayEvent): void {
		const d = event.d as Fields;
		switch (event.op) {
			case WsOp.READY:
				return this.ready?.(d);
			case WsOp.SUBSCRIBED:
				return this.subscribing.shift()?.();
			case WsOp.SESSION_ENDED:
				this.endReason = String(d.reason);
				return;
			case WsOp.INTERACTION_CREATE:
				// Nobody is there to answer in time.
				if (this.waiting) return;
		}
		if (HANDLED.has(event.op)) this.enqueue(event);
	}

	/** Something happened to the bot's own place on a server. */
	recheck(serverId: string): void {
		this.enqueue({ op: WsOp.PERMISSION_OVERRIDE_UPDATE, d: { server_id: serverId, silent: true } });
	}

	private enqueue(event: GatewayEvent): void {
		if (this.closed) return;
		if (this.queue.length >= MAX_KEPT_EVENTS) return this.hangUp('Too much is happening at once');
		this.queue.push({ event, at: ++this.received });
		void this.work();
	}

	private async work(): Promise<void> {
		if (this.working || !this.started) return;
		this.working = true;
		try {
			for (let next = this.queue.shift(); next && !this.closed; next = this.queue.shift()) {
				this.via = next.event.via_bot;
				await this.handle(next.event, next.at);
				this.via = undefined;
			}
		} catch (err) {
			// Not knowing what the bot may see is no reason to show it.
			this.options.onError(err);
			this.hangUp('Something went wrong');
		} finally {
			this.working = false;
		}
	}

	private async handle({ op, d: data }: GatewayEvent, at: number): Promise<void> {
		const d = (data ?? {}) as Fields;
		const serverId = (d.server_id ??
			(op === WsOp.SERVER_UPDATE || op === WsOp.SERVER_DELETE ? d.id : undefined)) as
			| string
			| undefined;
		const id = d.id as string;
		const had = this.channels.has(id);

		const aboutItself =
			(op === WsOp.MEMBER_UPDATE || op === WsOp.MEMBER_REMOVE) && d.user_id === this.did;
		if (serverId && (CHANGES_ACCESS.has(op) || aboutItself)) {
			if ((this.fresh.get(serverId) ?? 0) < at) await this.lookAgain(serverId);
			if (this.closed) return;
		}
		if (CHANGES_CONVERSATIONS.has(op)) {
			if ((this.fresh.get(CONVERSATIONS) ?? 0) < at) await this.lookAtConversations();
			return;
		}

		if (IN_CHANNEL[op]) {
			if (this.channels.has(d.channel_id as string)) this.emit({ [IN_CHANNEL[op]]: d });
			return;
		}
		if (IN_SERVER[op]) {
			if (serverId && this.people.has(serverId) && !d.silent) this.emit({ [IN_SERVER[op]]: d });
			return;
		}

		switch (op) {
			case WsOp.MESSAGE_DELETE:
				if (this.channels.has(d.channel_id as string)) {
					this.emit({ message_delete: { channel_id: d.channel_id, message_id: id } });
				}
				return;
			case WsOp.POLL_UPDATE:
				// With `poll_mine` it's the copy for the voter's other devices.
				if (!('poll_mine' in d) && this.channels.has(d.channel_id as string)) {
					this.emit({ poll_update: d });
				}
				return;
			case WsOp.CHANNEL_UPDATE:
				// One that just came into view was already announced as new.
				if (had && this.channels.has(id)) this.emit({ channel_update: d });
				return;
			case WsOp.THREAD_UPDATE:
				return this.threadChanged(d);
			case WsOp.ROLE_CREATE:
			case WsOp.ROLE_UPDATE:
				if (serverId && this.people.has(serverId)) {
					this.emit({ [op === WsOp.ROLE_CREATE ? 'role_create' : 'role_update']: toRole(d) });
				}
				return;
			case WsOp.MEMBER_UPDATE:
				return this.memberChanged(serverId, d);
			case WsOp.MEMBER_REMOVE:
				if (this.people.get(serverId ?? '')?.delete(d.user_id as string)) {
					this.emit({ member_remove: d });
				}
				return;
			case WsOp.PRESENCE_UPDATE_BROADCAST:
				if (this.knows(d.user_id)) this.emit({ presence_update: d });
				return;
			case WsOp.PROFILE_UPDATE:
				if (this.knows(d.did)) this.emit({ user_update: { user_id: d.did } });
				return;
			case WsOp.IDENTITY_CHANGED:
				return this.identityChanged(d.from as string, d.to as string);
			case WsOp.VOICE_STATE_UPDATE_BROADCAST:
				return this.callChanged(d);
			case WsOp.GRANT_UPDATE:
				return this.emit({ grant_update: d });
			case WsOp.INTERACTION_CREATE:
				this.emit({ interaction_create: toInteraction(d) });
		}
	}

	private async threadChanged(d: Fields): Promise<void> {
		const thread = (d.thread ?? {}) as Fields;
		const id = thread.id as string;
		const serverId = this.channels.get(thread.parent_id as string);
		// `following` marks the copy for one follower. The other one says the same.
		if (!serverId || 'following' in thread) return;
		if (!this.channels.has(id)) {
			this.channels.set(id, serverId);
			await this.subscribe([id]);
		}
		this.emit({ thread_update: d });
	}

	private identityChanged(from: string, to: string): void {
		if (from === this.did || !this.knows(from)) return;
		for (const people of this.people.values()) if (people.delete(from)) people.add(to);
		for (const [id, people] of this.friends) {
			this.friends.set(
				id,
				people.map((did) => (did === from ? to : did))
			);
		}
		this.emit({ user_id_change: { from, to } });
	}

	private async memberChanged(serverId: string | undefined, d: Fields): Promise<void> {
		const people = serverId && this.people.get(serverId);
		if (!people) return;
		people.add(d.user_id as string);
		// Some of these only say what changed.
		const member = d.role_ids ? d : await this.options.sight.member(serverId, d.user_id as string);
		if (member) this.emit({ member_update: member });
	}

	private callChanged(d: Fields): void {
		if (d.action === 'channel_users') {
			// The answer to joining a call. Others are told of a join instead.
			const mine = list(d.users).find((u) => u.user_id === this.did);
			if (mine) {
				const at = { ...mine, channel_id: d.channel_id };
				this.callChanged({ ...at, action: 'state_update', joined: true });
			}
			return;
		}
		const user = d.user_id as string;
		const channelId = d.channel_id as string | null;
		if (d.action === 'leave') return this.leftCall(user, channelId ?? undefined);
		// Only bots are in several calls, and their further ones aren't a `join`.
		if (d.action === 'join') {
			for (const id of [...(this.calls.get(user)?.keys() ?? [])]) {
				if (id !== channelId) this.leftCall(user, id);
			}
		}
		// Into a channel it can't see looks the same as leaving.
		if (!channelId || !this.channels.has(channelId)) return;
		const server_id = this.channels.get(channelId) ?? null;
		const action = d.joined || !this.calls.get(user)?.has(channelId) ? 'join' : d.action;
		this.inCall(user, channelId, server_id);
		this.emit({ voice_state_update: { action, state: { ...d, server_id } } });
	}

	private inCall(user: string, channelId: string, serverId: string | null): void {
		const calls = this.calls.get(user) ?? new Map<string, string | null>();
		this.calls.set(user, calls.set(channelId, serverId));
	}

	/** Out of this call, or all of them. */
	private leftCall(user: string, channelId?: string): void {
		const calls = this.calls.get(user);
		for (const [channel_id, server_id] of [...(calls ?? [])]) {
			if (channelId && channel_id !== channelId) continue;
			calls!.delete(channel_id);
			if (!calls!.size) this.calls.delete(user);
			const state = { user_id: user, channel_id, server_id };
			this.emit({ voice_state_update: { action: 'leave', state } });
		}
	}

	// ── What it can see ─────────────────────────────────────────────────────

	private knows(did: unknown): boolean {
		if (did === this.did) return true;
		const id = did as string;
		return (
			[...this.people.values()].some((people) => people.has(id)) ||
			[...this.friends.values()].some((people) => people.includes(id))
		);
	}

	/** Read a server again, and tell the bot what came into view or left it. */
	private async lookAgain(serverId: string): Promise<void> {
		const { sight, gateway } = this.options;
		const isNew = !this.people.has(serverId);
		if (isNew) await this.subscribe([serverId]);
		this.fresh.set(serverId, this.received);
		const seen = await sight.server(this.did, serverId);
		const before = [...this.channels].filter(([, s]) => s === serverId).map(([id]) => id);
		const now = new Map(seen?.channels.map((c) => [c.id as string, c]));

		const lost = before.filter((id) => !now.has(id));
		this.unsubscribe(lost);
		for (const id of lost) this.channels.delete(id);
		// Reading a channel is what lets it be in the call there.
		if (lost.length) await gateway.evictFromCall(this.did, serverId, lost);

		if (!seen) {
			this.unsubscribe([serverId]);
			this.fresh.delete(serverId);
			for (const [user, calls] of this.calls) {
				for (const [id, server] of calls) if (server === serverId) calls.delete(id);
				if (!calls.size) this.calls.delete(user);
			}
			if (this.people.delete(serverId)) this.emit({ server_delete: { server_id: serverId } });
			return;
		}
		if (isNew) {
			this.people.set(serverId, new Set(await sight.peopleIn(serverId)));
			this.emit({ server_create: seen.server });
		}
		const found = [...now.values()].filter((c) => !this.channels.has(c.id as string));
		for (const channel of found) this.channels.set(channel.id as string, serverId);
		await this.subscribe(found.map((c) => c.id as string));
		for (const id of lost) this.emit({ channel_delete: { id, server_id: serverId } });
		for (const channel of found.filter(isCurrent)) this.emit({ channel_create: channel });
		const came = new Set(found.map((c) => c.id));
		for (const state of sight.callsIn(serverId)) {
			const known = this.calls.get(state.user_id as string)?.has(state.channel_id as string);
			if (!came.has(state.channel_id) || known) continue;
			this.callChanged({ ...state, action: 'state_update', joined: true });
		}
	}

	private async lookAtConversations(): Promise<void> {
		this.fresh.set(CONVERSATIONS, this.received);
		const now = await this.options.sight.conversations(this.did);
		const ids = new Set(now.map((c) => c.id as string));
		const lost = [...this.friends.keys()].filter((id) => !ids.has(id));
		this.unsubscribe(lost);
		for (const id of lost) {
			this.channels.delete(id);
			this.friends.delete(id);
			this.emit({ channel_delete: { id } });
		}
		const found = now.filter((c) => !this.channels.has(c.id as string));
		for (const conversation of found) this.meet(conversation);
		await this.subscribe(found.map((c) => c.id as string));
		for (const conversation of found) this.emit({ channel_create: conversation });
	}

	private meet(conversation: Fields): void {
		this.channels.set(conversation.id as string, null);
		this.friends.set(conversation.id as string, conversation.others as string[]);
	}
}

/** Archived threads are followed too, but there can be a great many of them. */
const isCurrent = (channel: Fields): boolean =>
	channel.type !== 'thread' || new Date(channel.active_until as string).getTime() > Date.now();
