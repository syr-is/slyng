import type { Client } from '../client';
import { Collection } from '../collection';
import { Collector, firstOf, type AwaitOptions, type CollectorOptions } from '../collector';
import { SlyngError } from '../errors';
import { bodyToWire, idOf, type MessageOptions, type Ref } from '../message-options';
import { Permissions } from '../permissions';
import type { VoiceConnection } from '../voice-types';
import type * as wire from '../wire';
import { date, Manager, Structure } from './base';
import type { ComponentInteraction } from './interaction';
import type { Message } from './message';
import type { Server } from './server';
import type { User } from './user';
import type { VoiceState } from './voice-state';

/** Older messages are forgotten, or a busy channel would fill the memory. */
const MESSAGES_KEPT = 200;
/** The server hangs up on a bot that says too much at once. */
const TYPING_AGAIN_MS = 3_000;

export interface FetchMessagesOptions {
	limit?: number;
	/** Only messages before or after this one. */
	before?: Ref;
	after?: Ref;
}

export class ChannelMessages extends Manager {
	/** The latest ones the bot has seen. */
	readonly cache = new Collection<string, Message>();
	readonly #channelId: string;

	/** @internal */
	constructor(client: Client, channelId: string) {
		super(client);
		this.#channelId = channelId;
	}

	/** @internal */
	_add(message: Message): void {
		this.cache.set(message.id, message);
		if (this.cache.size > MESSAGES_KEPT) this.cache.delete(this.cache.keys().next().value!);
	}

	fetch(id: string): Promise<Message>;
	fetch(options?: FetchMessagesOptions): Promise<Collection<string, Message>>;
	async fetch(what: string | FetchMessagesOptions = {}) {
		const channelId = this.#channelId;
		const { rpc } = this.client;
		if (typeof what === 'string') {
			return this.client._message(await rpc.call('GetMessage', { channelId, messageId: what }));
		}
		const { limit, before, after } = what;
		return this.#collect(
			await rpc.call('ListMessages', {
				channelId,
				limit,
				before: before && idOf(before),
				after: after && idOf(after)
			})
		);
	}
	async fetchPins(): Promise<Collection<string, Message>> {
		return this.#collect(await this.client.rpc.call('ListPins', { channelId: this.#channelId }));
	}
	async delete(message: Ref): Promise<void> {
		const ref = { channelId: this.#channelId, messageId: idOf(message) };
		await this.client.rpc.call('DeleteMessage', ref);
	}
	#collect({ items }: wire.MessageList): Collection<string, Message> {
		return new Collection(items.map((m) => [m.id, this.client._message(m)]));
	}
}

export interface ChannelEdit {
	name?: string;
	topic?: string;
	/** Null takes it out of its category. */
	category?: Ref | null;
	slowModeSeconds?: number;
}
export interface PollOptions {
	question: string;
	options: string[];
	/** Whether people can pick several. */
	multiple?: boolean;
	anonymous?: boolean;
	hours: number;
}

/** Anywhere people write: text channels, voice channels, threads and direct messages. */
export class TextChannel extends Structure {
	readonly id: string;
	type = 'text';
	name: string | null = null;
	topic: string | null = null;
	serverId: string | null = null;
	categoryId: string | null = null;
	position = 0;
	slowModeSeconds = 0;
	lastMessageAt: Date | null = null;
	createdAt: Date | null = null;
	/** The other person, in direct messages. */
	recipientId: string | null = null;
	/** Only the id is known. */
	partial = true;
	readonly messages: ChannelMessages;
	private typedAt = 0;

	/** @internal */
	constructor(client: Client, id: string) {
		super(client);
		this.id = id;
		this.messages = new ChannelMessages(client, id);
	}

	/** @internal */
	_patch(data: wire.Channel): this {
		this.type = data.type;
		this.name = data.name ?? null;
		this.topic = data.topic ?? null;
		this.serverId = data.serverId ?? null;
		this.categoryId = data.categoryId ?? null;
		this.position = data.position;
		this.slowModeSeconds = data.slowModeSeconds ?? 0;
		this.lastMessageAt = date(data.lastMessageAt);
		this.createdAt = date(data.createdAt);
		this.recipientId = data.otherUserId ?? null;
		this.partial = false;
		return this;
	}

	isVoice(): this is VoiceChannel {
		return this.type === 'voice';
	}
	isThread(): this is ThreadChannel {
		return this.type === 'thread';
	}
	isDirect(): boolean {
		return this.type === 'direct';
	}

	get server(): Server | null {
		return (this.serverId && this.client.servers.cache.get(this.serverId)) || null;
	}
	get recipient(): User | null {
		return this.recipientId ? this.client._user(this.recipientId) : null;
	}

	async send(message: string | MessageOptions): Promise<Message> {
		const { rpc } = this.client;
		const body = await bodyToWire(rpc, this.id, message);
		return this.client._message(await rpc.call('SendMessage', { channelId: this.id, body }));
	}

	/** Shows the bot as typing for a few seconds. Calling it more often does no harm. */
	setTyping(): void {
		const now = Date.now();
		if (now - this.typedAt < TYPING_AGAIN_MS) return;
		this.typedAt = now;
		this.client._send({ typing: { channelId: this.id } });
	}

	/**
	 * Deletes the latest messages one by one, looking back through at most
	 * `count` of them. Gives back how many went.
	 */
	async purge(count: number, filter: (message: Message) => boolean = () => true): Promise<number> {
		let deleted = 0;
		let before: string | undefined;
		for (let left = count; left > 0; ) {
			const asked = Math.min(left, 50);
			const page = await this.messages.fetch({ limit: asked, before });
			for (const message of page.values()) {
				if (message.deleted || !filter(message)) continue;
				await message.delete();
				deleted++;
			}
			const oldest = page.toArray().sort((a, b) => +a.createdAt - +b.createdAt)[0];
			if (!oldest || page.size < asked) break;
			before = oldest.id;
			left -= page.size;
		}
		return deleted;
	}

	async createPoll({
		multiple = false,
		anonymous = false,
		...poll
	}: PollOptions): Promise<Message> {
		const request = { channelId: this.id, multiple, anonymous, ...poll };
		return this.client._message(await this.client.rpc.call('CreatePoll', request));
	}

	async edit({ category, ...changes }: ChannelEdit): Promise<this> {
		const categoryId = category === undefined ? undefined : category ? idOf(category) : '';
		const request = { channelId: this.id, categoryId, ...changes };
		return this._patch(await this.client.rpc.call('UpdateChannel', request));
	}
	setName(name: string): Promise<this> {
		return this.edit({ name });
	}
	setTopic(topic: string): Promise<this> {
		return this.edit({ topic });
	}
	async delete(): Promise<void> {
		await this.client.rpc.call('DeleteChannel', { channelId: this.id });
	}

	async fetchThreads(): Promise<ThreadChannel[]> {
		const { items } = await this.client.rpc.call('ListThreads', { channelId: this.id });
		return items.map((thread) => this.client._thread(thread));
	}

	/** What the bot may do here. */
	async fetchMyPermissions(): Promise<Permissions> {
		if (!this.serverId)
			throw new SlyngError('invalid', 'Only channels of a server have permissions');
		const request = { serverId: this.serverId, channelId: this.id };
		const { permissions } = await this.client.rpc.call('GetMyPermissions', request);
		return new Permissions(BigInt(permissions));
	}

	createMessageCollector(options?: CollectorOptions<Message>): Collector<Message> {
		return new Collector(
			this.client,
			'messageCreate',
			(m) =>
				'channelId' in m && 'content' in m && m.channelId === this.id ? (m as Message) : null,
			{ channelId: this.id },
			options
		);
	}
	/** The next message, or null when the time is up. The bot's own count too, so use a filter. */
	awaitMessage(options: AwaitOptions<Message> = {}): Promise<Message | null> {
		return firstOf(this.createMessageCollector({ ...options, max: 1 }));
	}
	/** Clicks on any of the bot's buttons and menus in this channel. */
	createComponentCollector(
		options?: CollectorOptions<ComponentInteraction>
	): Collector<ComponentInteraction> {
		return new Collector(
			this.client,
			'interactionCreate',
			(i) => ('isComponent' in i && i.isComponent() && i.channelId === this.id ? i : null),
			{ channelId: this.id },
			options
		);
	}

	override toString(): string {
		return this.name ?? this.id;
	}
}

export class ThreadChannel extends TextChannel {
	parentId: string | null = null;
	/** The message it was started from. */
	rootMessageId: string | null = null;
	createdBy: string | null = null;
	messageCount = 0;
	/** When it goes quiet, unless someone writes. */
	activeUntil: Date | null = null;

	/** @internal */
	override _patch(data: wire.Channel): this {
		super._patch(data);
		this.parentId = data.parentId ?? this.parentId;
		this.serverId ??= this.parent?.serverId ?? null;
		return this;
	}
	/** @internal */
	_patchThread(data: wire.Thread): this {
		this.type = 'thread';
		this.name = data.name;
		this.parentId = data.parentId;
		this.rootMessageId = data.rootMessageId ?? null;
		this.createdBy = data.createdBy;
		this.messageCount = data.messageCount;
		this.lastMessageAt = date(data.lastMessageAt);
		this.activeUntil = date(data.activeUntil);
		this.serverId ??= this.parent?.serverId ?? null;
		this.partial = false;
		return this;
	}

	get parent(): TextChannel | null {
		return (this.parentId && this.client.channels.cache.get(this.parentId)) || null;
	}
	get archived(): boolean {
		return !!this.activeUntil && this.activeUntil.getTime() <= Date.now();
	}

	private async update(changes: { name?: string; archived?: boolean }): Promise<this> {
		const request = { threadId: this.id, ...changes };
		return this._patchThread(await this.client.rpc.call('UpdateThread', request));
	}
	override setName(name: string): Promise<this> {
		return this.update({ name });
	}
	setArchived(archived = true): Promise<this> {
		return this.update({ archived });
	}
}

export class VoiceChannel extends TextChannel {
	/** Who is in the call. */
	get voiceStates(): Collection<string, VoiceState> {
		return this.client._voiceStatesIn((state) => state.channelId === this.id);
	}

	/** The bot's own call here, if it is in it. */
	get call(): VoiceConnection | null {
		return this.client.calls.get(this.id) ?? null;
	}

	/**
	 * Joins the call, and stays in any others. The bot leaves this one with
	 * `connection.leave()`. `connection.play()` plays something in it. Throws
	 * `too_many_calls` when the site doesn't allow the bot any more at once.
	 */
	join(): Promise<VoiceConnection> {
		const { client, id } = this;
		// One after the other, as the bot is in each channel once.
		const before = client._joining.get(id) ?? Promise.resolve();
		const joined = before.then(() => this.#join());
		const settled = joined.then(
			() => {},
			() => {}
		);
		client._joining.set(id, settled);
		void settled.then(() => client._joining.get(id) === settled && client._joining.delete(id));
		return joined;
	}

	async #join(): Promise<VoiceConnection> {
		const { client, id: channelId } = this;
		// Only now, so a bot that never joins a call doesn't load any of it.
		const { Call } = await import('../voice').catch((error: Error) => {
			throw new SlyngError('voice_unavailable', `Calls can't be loaded here: ${error.message}`);
		});
		let over = false;
		const stopWaiting = client._onDestroy(() => (over = true));
		await client.calls.get(channelId)?._makeWay();
		const connection = await Call.join({
			channelId,
			// Asked again on every way back in, since these tokens last a minute.
			getAccess: (publicKey, pqKeyHash) =>
				client.rpc.call('GetVoiceToken', { channelId, publicKey, pqKeyHash })
		}).finally(stopWaiting);
		if (over) {
			connection.leave('the bot disconnected');
			throw new SlyngError('destroyed', 'The bot disconnected before it was in the call');
		}
		if (connection.isClosed) throw new SlyngError('conflict', 'The call ended at once');
		client.calls.set(channelId, connection);
		client.setVoiceState({ channelId });
		const forget = client._onDestroy(() => connection.leave('the bot disconnected'));
		connection.once('closed', () => {
			forget();
			client.calls.delete(channelId);
			client._leftCall(channelId);
		});
		return connection;
	}
}
