import { EventEmitter } from 'node:events';
import { Acting } from './acting';
import { Collection } from './collection';
import { Connection, type EventName, TIMING } from './connection';
import { core } from './core';
import { SlyngError, trying } from './errors';
import {
	askFor,
	ownIdentity,
	type BotGrant,
	type GrantNews,
	type GrantRequest,
	type GrantRequestOptions
} from './grants';
import { idOf, type MessageOptions, type Ref } from './message-options';
import { loadNative } from './native-module';
import { Rpc, type Request } from './rpc';
import { signCall, type Identity, type Place } from './signing';
import { sleep } from './sleep';
import { TextChannel, ThreadChannel, VoiceChannel } from './structures/channel';
import { interactionFrom, type AnyInteraction } from './structures/interaction';
import { Message, type PollResults } from './structures/message';
import { Commands, Member, Role, Server, type Category } from './structures/server';
import { User, type Presence } from './structures/user';
import type { Broadcast, VoiceConnection } from './voice-types';
import { VoiceState } from './structures/voice-state';
import { ANSWERS_KEPT, AUTHOR_WAIT_MS, JUST_JOINED_MS, LOOK_AGAIN_MS } from './tables';
import type * as wire from './wire';

export interface PresenceOptions {
	status?: 'online' | 'idle' | 'dnd' | 'invisible';
	customStatus?: string;
	customEmoji?: string;
}
export interface ClientOptions {
	/** The address of the Slyng site, such as `https://app.slyng.gg`. */
	url: string;
	presence?: PresenceOptions;
	/**
	 * The bot's own key, from `newBotKey()` or the page for developers. With it the bot can
	 * ask people to act for them, and signs what it does. Keep it where the token is.
	 */
	key?: string;
	/**
	 * Only start as this one. With the token of the other, `login()` fails with
	 * `wrong_environment`, before the bot has seen anything.
	 */
	expect?: BotEnvironment['kind'];
	/**
	 * `native` has `@slyng/bot-media` do the calls, which has to be installed too.
	 * `new Client()` throws `native_unavailable` if it can't be loaded.
	 */
	media?: 'typescript' | 'native';
	/** Allow plain http:// to another computer. Anyone in between can then read the token. */
	allowInsecure?: boolean;
}
/** The live bot, or a sandbox to try things out in. */
export interface BotEnvironment {
	kind: 'production' | 'sandbox';
	/** Of the sandbox, such as `Staging`. */
	name: string | null;
}
export interface OwnVoiceState {
	channelId: string;
	selfMute?: boolean;
	selfDeaf?: boolean;
	hasCamera?: boolean;
	hasScreen?: boolean;
}

export interface DeletedMessage {
	id: string;
	channel: TextChannel;
	/** What it was, if the bot remembers it. */
	message: Message | null;
}
export interface ReactionChange {
	messageId: string;
	channel: TextChannel;
	/** The message, if the bot remembers it. `channel.messages.fetch()` gets it otherwise. */
	message: Message | null;
	/** The emoji, or the shortcode of a custom one. */
	value: string;
	kind?: string;
	imageUrl?: string;
	/** The bot that did it for that person, if it was one. */
	viaBot: string | null;
}
export interface PinChange {
	messageId: string;
	channel: TextChannel;
	message: Message | null;
	pinnedBy: string | null;
	/** The bot that did it for that person, if it was one. */
	viaBot: string | null;
}
export interface PollChange {
	messageId: string;
	channel: TextChannel;
	message: Message | null;
	results: PollResults | null;
	endsAt: Date | null;
}

/** `before` is null when the bot hadn't seen it yet. */
type Change<T> = [before: T | null, after: T];

export interface ClientEvents {
	/** Connected for the first time. The servers and channels are there. */
	ready: [client: Client];
	reconnecting: [info: { attempt: number; delayMs: number }];
	/** Back again. `missed` tells whether some events were lost in between. */
	resumed: [info: { missed: boolean }];
	/** The connection is gone for good, or one of your own async listeners failed. */
	error: [error: Error];

	messageCreate: [message: Message];
	messageUpdate: Change<Message>;
	messageDelete: [deleted: DeletedMessage];
	messageReactionAdd: [reaction: ReactionChange, user: User];
	messageReactionRemove: [reaction: ReactionChange, user: User];
	messagePin: [pin: PinChange];
	messageUnpin: [pin: PinChange];
	pollUpdate: [poll: PollChange];
	typingStart: [typing: { channel: TextChannel; user: User }];
	/** Started, renamed, archived, or someone wrote in it. */
	threadUpdate: Change<ThreadChannel>;
	interactionCreate: [interaction: AnyInteraction];
	/** Something a person allowed ends in 3 days. The bot can ask them again. */
	grantEnding: [grant: GrantNews];
	/** It is over. Forget the grant. */
	grantEnded: [grant: GrantNews];

	channelCreate: [channel: TextChannel];
	channelUpdate: Change<TextChannel>;
	channelDelete: [channel: TextChannel];
	categoryCreate: [category: Category];
	categoryUpdate: Change<Category>;
	categoryDelete: [deleted: { id: string; server: Server }];
	roleCreate: [role: Role];
	roleUpdate: Change<Role>;
	roleDelete: [role: Role];

	memberJoin: [member: Member];
	memberUpdate: Change<Member>;
	memberLeave: [member: Member];
	presenceUpdate: Change<Presence>;
	userUpdate: Change<User>;
	/** Someone's account got a new ID. Rename whatever you keep about them. */
	userIdChange: [change: { from: string; user: User }];
	voiceStateUpdate: Change<VoiceState>;

	/** The bot was added to a server. */
	serverCreate: [server: Server];
	serverUpdate: Change<Server>;
	/** The bot was taken out, or the server was deleted. */
	serverDelete: [server: Server];
	/** Something changed: fetch them again if you need them. */
	invitesUpdate: [server: Server];
	emojisUpdate: [server: Server];
	overridesUpdate: [server: Server];
}

class Users {
	/** Everyone the bot came across. */
	readonly cache = new Collection<string, User>();
	readonly #fetching = new Map<string, Promise<User>>();
	readonly #client: Client;

	constructor(client: Client) {
		this.#client = client;
	}
	/** From the cache if they are in it, unless you `force` it. */
	async fetch(user: Ref, { force = false } = {}): Promise<User> {
		const id = idOf(user);
		const known = this.cache.get(id);
		if (known && !known.partial && !force) return known;
		let fetching = this.#fetching.get(id);
		if (!fetching) {
			fetching = this.#client.rpc
				.call('GetUser', { userId: id })
				.then((data) => this.#client._user(id)._patch(data))
				.finally(() => this.#fetching.delete(id));
			this.#fetching.set(id, fetching);
		}
		return fetching;
	}
	/** The same as `user.send()`. */
	send(user: Ref, message: string | MessageOptions): Promise<Message> {
		return this.#client._user(idOf(user)).send(message);
	}
}

class Servers {
	readonly cache = new Collection<string, Server>();
}

class Channels {
	/** Every channel the bot can read, direct messages included. */
	readonly cache = new Collection<string, TextChannel>();
	readonly #client: Client;

	constructor(client: Client) {
		this.#client = client;
	}
	async fetchDirect(): Promise<TextChannel[]> {
		const { items } = await this.#client.rpc.call('ListDirectMessages');
		return items.map((channel) => this.#client._channel(channel));
	}
}

export class Client extends EventEmitter<ClientEvents> {
	readonly servers = new Servers();
	readonly channels = new Channels(this);
	readonly users = new Users(this);
	/** Commands that work in every server and in direct messages. */
	readonly commands: Commands = new Commands(this);
	readonly presences = new Collection<string, Presence>();
	/**
	 * Who is in a call, by DID. Bots can be in several, and here it is the one
	 * they joined last. `voiceStatesOf()` has all of them.
	 */
	readonly voiceStates = new Collection<string, VoiceState>();
	/** The calls this bot is in, by the ID of their channel. */
	readonly calls = new Collection<string, VoiceConnection>();
	/** The bot. Null until it is ready. */
	user: User | null = null;
	/** Whether it is the live one. Null until it is ready. */
	environment: BotEnvironment | null = null;

	readonly #options: ClientOptions;
	#presence?: PresenceOptions;
	#rpc: Rpc | null = null;
	#connection: Connection | null = null;
	#ready = false;
	#session = new AbortController();
	#own: Promise<Identity> | null = null;
	#ownId: string | null = null;
	/** What came of requests, until somebody asks. */
	readonly #answers = new Map<string, wire.GrantUpdate>();
	readonly #answered = new EventEmitter<Record<string, [wire.GrantUpdate]>>();
	readonly #queues = new Map<string, Promise<unknown>>();
	readonly #lookedUp = new Map<string, number>();
	/** @internal Joins on their way, by channel. */
	readonly _joining = new Map<string, Promise<void>>();
	/** DID → channel → where they are. */
	readonly #inCalls = new Map<string, Map<string, VoiceState>>();
	/** What the bot said about itself, for each of its calls. */
	readonly #ownVoice = new Map<string, OwnVoiceState>();
	/** Calls it joined, left or changed while there was no connection to say so. */
	readonly #unsaid = new Set<string>();
	readonly #onDestroy = new Set<() => void>();

	constructor(options: ClientOptions) {
		super({ captureRejections: true });
		// Each collector listens too, so there is no telling how many are too many.
		this.setMaxListeners(0);
		if (options.media === 'native') loadNative();
		this.#options = options;
		this.#presence = options.presence;
	}

	/** Connected, and the caches are filled. */
	isReady(): boolean {
		return this.#ready && !!this.#connection?.open;
	}

	/**
	 * Connects, and stays connected until `destroy()`. Rejects when the token
	 * isn't accepted or the server can't be reached.
	 */
	async login(token: string): Promise<void> {
		if (this.#rpc) throw new SlyngError('invalid', 'This client is already logged in');
		const secret = trying(() => core().calls.checkToken(typeof token === 'string' ? token : ''));
		// Tokens from before 1.4.1 don't say. The server does, once the bot is connected.
		const told = /^slyng_(live|sandbox)_/.exec(secret)?.[1];
		if (told) this.#check(told === 'live' ? 'production' : 'sandbox');
		const rpc = new Rpc(this.#options.url, secret, this.#options.allowInsecure);
		this.#rpc = rpc;
		rpc.sign = (method, request) => this.#signed(method, request);
		this.#session = new AbortController();
		const { signal } = this.#session;

		await new Promise<void>((resolve, reject) => {
			signal.addEventListener('abort', () =>
				reject(new SlyngError('destroyed', 'The client was destroyed'))
			);
			this.#connection = new Connection(rpc, {
				event: (name, frame) => {
					if (name !== 'ready') return this.#handle(name, frame);
					const { environment } = frame.ready!;
					const kind = environment?.kind === 'sandbox' ? 'sandbox' : 'production';
					try {
						this.#check(kind);
					} catch (err) {
						reject(err);
						return this.destroy();
					}
					this.environment = { kind, name: environment?.sandboxName || null };
					this.#start(frame.ready!);
					if (this.#ready) return;
					this.#ready = true;
					resolve();
					this.emit('ready', this);
				},
				resumed: (replayed) => {
					this.#sayVoice();
					this.emit('resumed', { missed: !replayed });
				},
				reconnecting: (attempt, delayMs) => this.emit('reconnecting', { attempt, delayMs }),
				failed: (error) => {
					const wasReady = this.#ready;
					reject(error);
					this.destroy();
					if (wasReady) this.emit('error', error);
				}
			});
			void this.#connection.run();
		});
	}

	#check(kind: BotEnvironment['kind']): void {
		const { expect } = this.#options;
		if (!expect || expect === kind) return;
		const names = { production: 'the live bot', sandbox: 'a sandbox' };
		throw new SlyngError(
			'wrong_environment',
			`This is the token of ${names[kind]}, and the program expects ${names[expect]}`
		);
	}

	/** Disconnects. Nothing keeps the process alive after this. */
	destroy(): void {
		this.#connection?.close();
		this.#rpc?.close();
		this.#connection = null;
		this.#rpc = null;
		this.#own = this.#ownId = null;
		this.#ready = false;
		this.environment = null;
		this.#ownVoice.clear();
		this.#unsaid.clear();
		this.#session.abort();
		for (const run of [...this.#onDestroy]) run();
	}

	// ── Acting for people ──────────────────────────────────────────────────

	/** Does things for someone who allowed it. Each of them is signed with that grant. */
	as(grant: BotGrant): Acting {
		return new Acting(this, grant);
	}

	/**
	 * Asks someone to let the bot know them or act for them. Send them the link or the
	 * button, and wait for the `answer()`. Needs the option `key`.
	 */
	async requestGrant(options: GrantRequestOptions): Promise<GrantRequest> {
		// If it didn't work before, the creator may have set it right since.
		if (!this.#ownId) this.#own = null;
		return askFor(this.rpc, await this.#identity(), options, (id, withinMs) =>
			this.#newsOf(id, withinMs)
		);
	}

	/** The bot itself, as it signs. Asked for once per connection. */
	#identity(): Promise<Identity> {
		const { key } = this.#options;
		if (!key) {
			return Promise.reject(
				new SlyngError('no_key', 'Give the client a key first. newBotKey() makes one')
			);
		}
		if (!this.user) return Promise.reject(new SlyngError('not_ready', 'The bot is not ready yet'));
		if (!this.#own) {
			const asked = ownIdentity(this.rpc, key, this.user.id).then((own) => {
				this.#ownId = own.grant;
				return own;
			});
			this.#own = asked;
			// It may have been the server that was restarting, so not for good.
			asked.catch(() => {
				const forget = () => {
					if (this.#own === asked) this.#own = null;
				};
				setTimeout(forget, TIMING.keyAgainMs).unref();
			});
		}
		return this.#own;
	}

	/** What the bot changes as itself is signed too, where it knows enough to do so. */
	#signed(method: string, request: unknown): Promise<Uint8Array | undefined> | undefined {
		if (!this.#options.key || !this.user) return;
		if (!core().signing.signedAsBot(method)) return;
		const { channelId, threadId, serverId, messageId } = request as Record<string, string>;
		const place: Place = { serverId };
		if (channelId || threadId) {
			const channel = this.channels.cache.get(channelId ?? threadId);
			if (!channel || channel.partial) return;
			place.serverId = channel.serverId;
			if (method === 'EditMessage' || method === 'DeleteMessage') {
				const message = channel.messages.cache.get(messageId);
				if (!message) return;
				place.edits = message.actionId;
				if (message.authorId !== this.user.id) place.action = 'messages.moderate';
			}
		} else if (!serverId && method !== 'OpenDirectMessage') return;
		return this.#identity().then(
			(own) => signCall(method, request, own, place),
			// It goes on without, as bots without a key do. `requestGrant` says what is wrong.
			() => undefined
		);
	}

	async #newsOf(id: string, withinMs: number): Promise<wire.GrantUpdate | null> {
		const early = this.#answers.get(id);
		if (early) {
			this.#answers.delete(id);
			return early;
		}
		const { signal } = this.#session;
		const over = new AbortController();
		const told = new Promise<wire.GrantUpdate>((resolve) => {
			this.#answered.once(id, resolve);
			over.signal.addEventListener('abort', () => this.#answered.off(id, resolve));
		});
		const stop = AbortSignal.any([signal, over.signal]);
		const news = await Promise.race([told, sleep(withinMs, stop).then(() => null)]);
		over.abort();
		if (signal.aborted) throw new SlyngError('destroyed', 'The client was destroyed');
		return news;
	}

	#grantNews(update: wire.GrantUpdate): void {
		const { state, request, grantId, expiresAt, code } = update;
		if (request) {
			if (this.#answered.emit(request, update)) return;
			this.#answers.set(request, update);
			if (this.#answers.size > ANSWERS_KEPT)
				this.#answers.delete(this.#answers.keys().next().value!);
		} else if (grantId && state === 'ending') {
			this.emit('grantEnding', { grantId, expiresAt: new Date(expiresAt!) });
		} else if (grantId && state === 'ended') {
			if (grantId === this.#ownId) this.#own = this.#ownId = null;
			this.emit('grantEnded', { grantId, code: code as GrantNews['code'] });
		}
	}

	setPresence(presence: PresenceOptions): void {
		this.#presence = presence;
		const { status = 'online', ...custom } = presence;
		this._send({ presence: { status, ...custom } });
	}

	/** What the bot said about the call it joined last, of those it is in. */
	get voiceState(): OwnVoiceState | null {
		return [...this.#ownVoice.values()].at(-1) ?? null;
	}

	/**
	 * Tells everyone about the bot in a call, and changes nothing about its
	 * others. `channel.join()` does it by itself. With null it is in none.
	 */
	setVoiceState(state: OwnVoiceState | null): void {
		const before = [...this.#ownVoice.keys()];
		if (!state) this.#ownVoice.clear();
		else this.#ownVoice.set(state.channelId, state);
		if (this._send({ voice: state ? { ...state, inCall: true } : {} })) return;
		for (const id of state ? [state.channelId] : before) this.#unsaid.add(id);
	}

	/** What changed while the connection was away. */
	#sayVoice(): void {
		const changed = [...this.#unsaid];
		this.#unsaid.clear();
		for (const channelId of changed) {
			const state = this.#ownVoice.get(channelId);
			if (state) this.setVoiceState(state);
			else this.#sayLeft(channelId);
		}
	}

	#sayLeft(channelId: string): void {
		// For the last one, in the words that sites from before 1.4 know too.
		const voice = this.#ownVoice.size ? { channelId, inCall: false } : {};
		if (!this._send({ voice })) this.#unsaid.add(channelId);
	}

	/** @internal */
	_leftCall(channelId: string): void {
		if (this.#ownVoice.delete(channelId)) this.#sayLeft(channelId);
	}

	/** Every call someone is in. More than one only for bots. */
	voiceStatesOf(user: Ref): VoiceState[] {
		return [...(this.#inCalls.get(idOf(user))?.values() ?? [])];
	}

	/** @internal By DID, for a channel or server. */
	_voiceStatesIn(matches: (state: VoiceState) => boolean): Collection<string, VoiceState> {
		const found = new Collection<string, VoiceState>();
		for (const calls of this.#inCalls.values()) {
			for (const state of calls.values()) if (matches(state)) found.set(state.userId, state);
		}
		return found;
	}

	#joinedCall(state: VoiceState): void {
		const calls = this.#inCalls.get(state.userId) ?? new Map<string, VoiceState>();
		this.#inCalls.set(state.userId, calls.set(state.channelId!, state));
		this.voiceStates.set(state.userId, state);
	}

	/** Out of this call, or all of them. */
	#leftCalls(userId: string, matches: (state: VoiceState) => boolean = () => true): void {
		const calls = this.#inCalls.get(userId);
		for (const [id, state] of calls ?? []) if (matches(state)) calls!.delete(id);
		const last = [...(calls?.values() ?? [])].at(-1);
		if (last) this.voiceStates.set(userId, last);
		else {
			this.#inCalls.delete(userId);
			this.voiceStates.delete(userId);
		}
	}

	/** Something for any number of this client's calls to show, all at the same point. */
	async createBroadcast(): Promise<Broadcast> {
		if (this._isNative) return new (await import('./voice/native')).BroadcastInRust();
		return new (await import('./voice')).Broadcast();
	}

	/** @internal */
	get _isNative(): boolean {
		return this.#options.media === 'native';
	}

	/** @internal */
	get rpc(): Rpc {
		if (!this.#rpc) throw new SlyngError('not_ready', 'Call client.login() first');
		return this.#rpc;
	}
	/** @internal */
	_send(frame: Request<wire.ClientFrame>): boolean {
		return this.#connection?.send(frame) ?? false;
	}
	/** @internal */
	_onDestroy(run: () => void): () => void {
		this.#onDestroy.add(run);
		return () => this.#onDestroy.delete(run);
	}

	// ── The caches ─────────────────────────────────────────────────────────

	/** @internal */
	_user(id: string): User {
		let user = this.users.cache.get(id);
		if (!user) this.users.cache.set(id, (user = new User(this, id)));
		return user;
	}
	/** @internal */
	_channel(data: wire.Channel): TextChannel {
		const Kind =
			data.type === 'voice' ? VoiceChannel : data.type === 'thread' ? ThreadChannel : TextChannel;
		return this.#channelAs(Kind, data.id)._patch(data);
	}
	/** @internal */
	_thread(data: wire.Thread): ThreadChannel {
		return this.#channelAs(ThreadChannel, data.id)._patchThread(data);
	}
	/** @internal */
	_channelById(id: string): TextChannel {
		return this.channels.cache.get(id) ?? this.#channelAs(TextChannel, id);
	}
	#channelAs<C extends TextChannel>(Kind: new (client: Client, id: string) => C, id: string): C {
		const known = this.channels.cache.get(id);
		if (known?.constructor === Kind) return known as C;
		const channel = new Kind(this, id);
		for (const message of known?.messages.cache.values() ?? []) channel.messages._add(message);
		this.channels.cache.set(id, channel);
		return channel;
	}
	/** @internal */
	_message(data: wire.Message): Message {
		const { messages } = this._channelById(data.channelId);
		const known = messages.cache.get(data.id);
		if (known) return known._patch(data);
		const message = new Message(this, data);
		if (!message.ephemeral) messages._add(message);
		return message;
	}
	#server(data: wire.Server): Server {
		const known = this.servers.cache.get(data.id);
		if (known) return known._patch(data);
		const server = new Server(this, data);
		this.servers.cache.set(server.id, server);
		return server;
	}

	// ── What happens ───────────────────────────────────────────────────────

	/** Everything as it is now, on the first connection and after a long break. */
	#start({ user, servers, channels, presences, voiceStates }: wire.Ready): void {
		if (user) this.user = this._user(user.id)._patch(user);

		const serverIds = new Set(servers.map((s) => s.id));
		for (const id of this.servers.cache.keys()) {
			if (!serverIds.has(id)) this.servers.cache.delete(id);
		}
		for (const data of servers) {
			const server = this.#server(data);
			server.members.cache.clear();
			// Only if someone wanted them before.
			if (server.roles.cache.size) server.roles.fetch().catch(() => {});
			if (server.categories.cache.size) server.categories.fetch().catch(() => {});
		}

		const channelIds = new Set(channels.map((c) => c.id));
		for (const id of this.channels.cache.keys()) {
			if (!channelIds.has(id)) this.channels.cache.delete(id);
		}
		for (const channel of channels) this._channel(channel).messages.cache.clear();

		this.presences.clear();
		for (const presence of presences) this.presences.set(presence.userId, presence);
		this.voiceStates.clear();
		this.#inCalls.clear();
		for (const state of voiceStates) this.#joinedCall(new VoiceState(this, state));

		if (this.#presence) this.setPresence(this.#presence);
		// A new session has none of the calls of the old one.
		this.#unsaid.clear();
		for (const state of [...this.#ownVoice.values()]) this.setVoiceState(state);
	}

	/**
	 * Events of a channel go out in order, also when a message first has to wait
	 * for something. Other channels don't wait along.
	 */
	#inOrder(channelId: string, first: Promise<unknown> | null, emit: () => void): void {
		const queue = this.#queues.get(channelId);
		if (!queue && !first) return emit();
		const { signal } = this.#session;
		const patience = first && Promise.race([first, sleep(AUTHOR_WAIT_MS, signal)]);
		const turn = Promise.all([queue, patience]).then(() => {
			if (this.#queues.get(channelId) === turn) this.#queues.delete(channelId);
		});
		this.#queues.set(channelId, turn);
		void turn.then(() => {
			if (!signal.aborted) emit();
		});
	}

	/** Bots check `message.author.bot`, so it has to be right from the start. */
	#lookUp(message: Message): Promise<unknown> | null {
		const { author, channel } = message;
		const missing: Promise<unknown>[] = [];
		const look = (id: string, fetch: () => Promise<unknown>) => {
			const now = Date.now();
			if (now - (this.#lookedUp.get(id) ?? -Infinity) < LOOK_AGAIN_MS) return;
			this.#lookedUp.set(id, now);
			missing.push(
				fetch().then(
					() => this.#lookedUp.delete(id),
					() => {}
				)
			);
		};
		if (author.partial) look(author.id, () => author.fetch());
		// Most likely someone's first direct message.
		if (channel.partial) {
			look(channel.id, async () => {
				await this.channels.fetchDirect();
				if (this._channelById(channel.id).partial) throw new Error('Not a direct message');
			});
		}
		return missing.length ? Promise.all(missing) : null;
	}

	#handle(name: EventName, frame: wire.ServerFrame): void {
		switch (name) {
			case 'messageCreate': {
				const message = this._message(frame.messageCreate!);
				message.channel.lastMessageAt = message.createdAt;
				return this.#inOrder(message.channelId, this.#lookUp(message), () =>
					this.emit('messageCreate', message)
				);
			}
			case 'messageUpdate': {
				const data = frame.messageUpdate!;
				const known = this.channels.cache.get(data.channelId)?.messages.cache.get(data.id);
				const before = known?._clone() ?? null;
				const after = this._message(data);
				return this.#inOrder(data.channelId, null, () => this.emit('messageUpdate', before, after));
			}
			case 'messageDelete': {
				const { messageId: id, channelId } = frame.messageDelete!;
				const channel = this._channelById(channelId);
				const message = channel.messages.cache.get(id) ?? null;
				channel.messages.cache.delete(id);
				if (message) message.deleted = true;
				return this.#inOrder(channelId, null, () =>
					this.emit('messageDelete', { id, channel, message })
				);
			}
			case 'reactionAdd':
				return this.#reaction(frame.reactionAdd!, 1, frame.viaBot);
			case 'reactionRemove':
				return this.#reaction(frame.reactionRemove!, -1, frame.viaBot);
			case 'grantUpdate':
				return this.#grantNews(frame.grantUpdate!);
			case 'pinAdd':
			case 'pinRemove': {
				const pinned = name === 'pinAdd';
				const { channelId, messageId, pinnedBy = null } = (frame.pinAdd ?? frame.pinRemove)!;
				const { channel, message } = this.#messageAt(channelId, messageId);
				if (message) message.pinned = pinned;
				return this.#inOrder(channelId, null, () =>
					this.emit(pinned ? 'messagePin' : 'messageUnpin', {
						messageId,
						channel,
						message,
						pinnedBy,
						viaBot: frame.viaBot ?? null
					})
				);
			}
			case 'pollUpdate': {
				const { channelId, messageId, pollResults, endsAt } = frame.pollUpdate!;
				const { channel, message } = this.#messageAt(channelId, messageId);
				if (message && pollResults) message.pollResults = pollResults;
				if (message?.poll && endsAt) message.poll = { ...message.poll, endsAt };
				return this.#inOrder(channelId, null, () =>
					this.emit('pollUpdate', {
						messageId,
						channel,
						message,
						results: pollResults ?? null,
						endsAt: endsAt ? new Date(endsAt) : null
					})
				);
			}
			case 'typingStart': {
				const { channelId, userId } = frame.typingStart!;
				this.emit('typingStart', {
					channel: this._channelById(channelId),
					user: this._user(userId)
				});
				return;
			}
			case 'threadUpdate': {
				const { thread } = frame.threadUpdate!;
				if (!thread) return;
				const known = this.channels.cache.get(thread.id);
				const before = known?.isThread() ? known._clone() : null;
				this.emit('threadUpdate', before, this._thread(thread));
				return;
			}
			case 'interactionCreate': {
				const interaction = interactionFrom(this, frame.interactionCreate!);
				if (interaction) this.emit('interactionCreate', interaction);
				return;
			}

			case 'channelCreate':
				this.emit('channelCreate', this._channel(frame.channelCreate!));
				return;
			case 'channelUpdate': {
				const data = frame.channelUpdate!;
				const before = this.channels.cache.get(data.id)?._clone() ?? null;
				this.emit('channelUpdate', before, this._channel(data));
				return;
			}
			case 'channelDelete': {
				const channel = this._channelById(frame.channelDelete!.id);
				this.channels.cache.delete(channel.id);
				this.emit('channelDelete', channel);
				return;
			}
			case 'serverCreate':
				return this.#joined(frame.serverCreate!);
			case 'serverUpdate': {
				const data = frame.serverUpdate!;
				const before = this.servers.cache.get(data.id)?._clone() ?? null;
				this.emit('serverUpdate', before, this.#server(data));
				return;
			}
			case 'serverDelete': {
				const server = this.servers.cache.get(frame.serverDelete!.serverId);
				if (!server) return;
				const channels = server.channels.cache;
				this.servers.cache.delete(server.id);
				for (const id of channels.keys()) this.channels.cache.delete(id);
				for (const id of server.voiceStates.keys()) {
					this.#leftCalls(id, (state) => state.serverId === server.id);
				}
				this.emit('serverDelete', server);
				return;
			}
			case 'presenceUpdate': {
				const after = frame.presenceUpdate!;
				const before = this.presences.get(after.userId) ?? null;
				this.presences.set(after.userId, after);
				this.emit('presenceUpdate', before, after);
				return;
			}
			case 'userUpdate': {
				// Only says who. Someone the bot never saw doesn't need looking up.
				const user = this.users.cache.get(frame.userUpdate!.userId);
				if (!user || user.partial) return;
				const before = user._clone();
				user.fetch().then(
					() => this.emit('userUpdate', before, user),
					() => {}
				);
				return;
			}
			case 'userIdChange': {
				const { from, to } = frame.userIdChange!;
				for (const map of [this.users.cache, this.presences]) map.delete(from);
				this.#leftCalls(from);
				const again: Promise<unknown>[] = [];
				for (const { members } of this.servers.cache.values()) {
					if (members.cache.delete(from)) again.push(members.fetch(to));
				}
				const user = this._user(to);
				void Promise.allSettled([user.fetch(), ...again]).then(() =>
					this.emit('userIdChange', { from, user })
				);
				return;
			}
			case 'voiceStateUpdate': {
				const { action, state } = frame.voiceStateUpdate!;
				if (!state) return;
				const left = action === 'leave' || !state.channelId;
				const { userId, channelId } = state;
				// Sites from before 1.4 don't say which one someone left.
				const before =
					(channelId ? this.#inCalls.get(userId)?.get(channelId) : this.voiceStates.get(userId)) ??
					null;
				const after = new VoiceState(this, left ? { ...state, channelId: undefined } : state);
				if (left) this.#leftCalls(userId, (s) => !channelId || s.channelId === channelId);
				else this.#joinedCall(after);
				this.emit('voiceStateUpdate', before, after);
				return;
			}
			default:
				return this.#handleInServer(name, frame);
		}
	}

	/** What only makes sense in a server the bot knows. */
	#handleInServer(name: EventName, frame: wire.ServerFrame): void {
		const data = frame[name] as { serverId?: string };
		const server = data.serverId ? this.servers.cache.get(data.serverId) : undefined;
		if (!server) return;
		switch (name) {
			case 'categoryCreate':
				this.emit('categoryCreate', server.categories._add(frame.categoryCreate!));
				return;
			case 'categoryUpdate': {
				const category = frame.categoryUpdate!;
				const before = server.categories.cache.get(category.id)?._clone() ?? null;
				this.emit('categoryUpdate', before, server.categories._add(category));
				return;
			}
			case 'categoryDelete': {
				const { id } = frame.categoryDelete!;
				server.categories.cache.delete(id);
				this.emit('categoryDelete', { id, server });
				return;
			}
			case 'roleCreate':
				this.emit('roleCreate', server.roles._add(frame.roleCreate!));
				return;
			case 'roleUpdate': {
				const role = frame.roleUpdate!;
				const before = server.roles.cache.get(role.id)?._clone() ?? null;
				this.emit('roleUpdate', before, server.roles._add(role));
				return;
			}
			case 'roleDelete': {
				const { id } = frame.roleDelete!;
				const role = server.roles.cache.get(id) ?? new Role(this, id);
				server.roles.cache.delete(id);
				this.emit('roleDelete', role);
				return;
			}
			case 'memberUpdate': {
				const member = frame.memberUpdate!;
				const before = server.members.cache.get(member.userId)?._clone() ?? null;
				const after = server.members._add(member);
				const age = Date.now() - (after.joinedAt?.getTime() ?? 0);
				if (!before && age < JUST_JOINED_MS) this.emit('memberJoin', after);
				else this.emit('memberUpdate', before, after);
				return;
			}
			case 'memberRemove': {
				const { userId, serverId } = frame.memberRemove!;
				const unknown = { serverId, userId, roleIds: [], voiceMuted: false, voiceDeafened: false };
				const member = server.members.cache.get(userId) ?? new Member(this, unknown);
				server.members.cache.delete(userId);
				this.emit('memberLeave', member);
				return;
			}
			case 'invitesUpdate':
			case 'emojisUpdate':
			case 'overridesUpdate':
				this.emit(name, server);
				return;
		}
	}

	/** Tells only once the channels are there, so a bot can say hello. */
	#joined(data: wire.Server): void {
		const isNew = !this.servers.cache.has(data.id);
		const server = this.#server(data);
		if (!isNew) return;
		const tell = () => {
			if (this.servers.cache.get(server.id) === server) this.emit('serverCreate', server);
		};
		void server.channels.fetch().then(tell, tell);
	}

	#messageAt(channelId: string, messageId: string) {
		const channel = this._channelById(channelId);
		return { channel, message: channel.messages.cache.get(messageId) ?? null };
	}

	#reaction(data: wire.ReactionEvent, change: 1 | -1, viaBot: string | null = null): void {
		const { channelId, messageId, userId, value, kind, imageUrl } = data;
		const { channel, message } = this.#messageAt(channelId, messageId);
		if (message) {
			const known = message.reactions.find((r) => r.value === value);
			const now = known ?? { value, kind, imageUrl, count: 0, me: false };
			if (!known) message.reactions.push(now);
			now.count += change;
			if (userId === this.user?.id) now.me = change === 1;
			message.reactions = message.reactions.filter((r) => r.count > 0);
		}
		this.#inOrder(channelId, null, () =>
			this.emit(
				change === 1 ? 'messageReactionAdd' : 'messageReactionRemove',
				{ messageId, channel, message, value, kind, imageUrl, viaBot },
				this._user(userId)
			)
		);
	}
}
