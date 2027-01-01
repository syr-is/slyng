import type { ButtonData, EmbedField, SelectOption } from '../builders';
import type { Client } from '../client';
import { Collector, firstOf, type AwaitOptions, type CollectorOptions } from '../collector';
import {
	bodyToWire,
	editToWire,
	idOf,
	type Attachment,
	type EditOptions,
	type MessageOptions,
	type Ref
} from '../message-options';
import type { PermissionName } from '../permissions';
import type * as wire from '../wire';
import { date, Structure } from './base';
import type { TextChannel, ThreadChannel } from './channel';
import type { ComponentInteraction } from './interaction';
import type { Member, Server } from './server';
import type { User } from './user';

export type Emoji = wire.Emoji;
export type Reaction = wire.Reaction;
export type Poll = wire.Poll;
export type PollResults = wire.PollResults;

/** An embed as it arrives. It can be sent again as it is. */
export interface Embed extends Omit<wire.Embed, 'fields'> {
	fields: EmbedField[];
}
export interface MessageComponent {
	type: string;
	customId?: string;
	label?: string;
	style?: ButtonData['style'];
	url?: string;
	emoji?: string;
	placeholder?: string;
	disabled: boolean;
	options: SelectOption[];
	minValues?: number;
	maxValues?: number;
}

export class Message extends Structure {
	readonly id: string;
	readonly channelId: string;
	readonly authorId: string;
	readonly createdAt: Date;
	type = 'text';
	content = '';
	embeds: Embed[] = [];
	components: { components: MessageComponent[] }[] = [];
	attachments: Attachment[] = [];
	reactions: Reaction[] = [];
	/** The ids of the messages this one answers. */
	replyTo: string[] = [];
	/** The DIDs of whoever is mentioned, and `everyone`. */
	mentions: string[] = [];
	poll: Poll | null = null;
	pollResults: PollResults | null = null;
	/** The command or button this message answers. */
	interaction: wire.MessageInteraction | null = null;
	threadId: string | null = null;
	pinned = false;
	deleted = false;
	/** Only one person sees it, and it isn't stored. */
	ephemeral = false;
	editedAt: Date | null = null;
	/** The DID of the bot that sent it for the author, if it was one. The site says so. */
	viaBot: string | null = null;
	/** The signed action behind it. */
	actionId: string | null = null;
	/**
	 * Only on a message you just sent: the permission without which part of it
	 * had no effect. `MENTION_EVERYONE` when `@everyone` told nobody.
	 */
	missing: PermissionName | null = null;
	/** @internal Private replies can only be changed through their interaction. */
	declare _interactionId?: string;

	/** @internal */
	constructor(client: Client, data: wire.Message) {
		super(client);
		this.id = data.id;
		this.channelId = data.channelId;
		this.authorId = data.senderId;
		this.createdAt = new Date(data.createdAt);
		this._patch(data);
	}

	/** @internal */
	_patch(data: wire.Message): this {
		this.type = data.type;
		this.content = data.content;
		this.embeds = data.embeds;
		this.components = data.components as { components: MessageComponent[] }[];
		this.attachments = data.attachments;
		this.reactions = data.reactions;
		this.replyTo = data.replyTo;
		this.mentions = data.mentions;
		this.poll = data.poll ?? null;
		this.pollResults = data.pollResults ?? null;
		this.interaction = data.interaction ?? null;
		if (data.thread) this.threadId = this.client._thread(data.thread).id;
		this.pinned = data.pinned;
		this.deleted = data.deleted;
		this.ephemeral = data.ephemeral;
		this.editedAt = date(data.editedAt);
		this.viaBot = data.viaBot ?? null;
		this.actionId = data.actionId ?? null;
		if (data.missing) this.missing = data.missing as PermissionName;
		return this;
	}

	/** Who wrote it. In `messageCreate` their name and picture are there already. */
	get author(): User {
		return this.client._user(this.authorId);
	}
	/** The author in this server, if the bot has seen them there. */
	get member(): Member | null {
		return this.server?.members.cache.get(this.authorId) ?? null;
	}
	get channel(): TextChannel {
		return this.client._channelById(this.channelId);
	}
	/** Null in direct messages. */
	get server(): Server | null {
		return this.channel.server;
	}
	get thread(): ThreadChannel | null {
		const thread = this.threadId && this.client.channels.cache.get(this.threadId);
		return thread && thread.isThread() ? thread : null;
	}
	/** Whether it mentions this person by name, or everyone. */
	isMentioned(user: Ref): boolean {
		return this.mentions.includes(idOf(user)) || this.mentions.includes('everyone');
	}

	private get ref() {
		return { channelId: this.channelId, messageId: this.id };
	}

	fetch(): Promise<Message> {
		return this.channel.messages.fetch(this.id);
	}

	reply(message: string | MessageOptions): Promise<Message> {
		const options = typeof message === 'string' ? { content: message } : message;
		return this.channel.send({ replyTo: this.id, ...options });
	}

	/** Changes only the parts you give. */
	async edit(changes: string | EditOptions): Promise<Message> {
		const { rpc } = this.client;
		if (this._interactionId) {
			const body = await bodyToWire(rpc, this.channelId, changes);
			const edit = { interactionId: this._interactionId, messageId: this.id, body };
			return this._patch(await rpc.call('EditInteractionMessage', edit));
		}
		const edit = { ...this.ref, ...editToWire(changes) };
		return this._patch(await rpc.call('EditMessage', edit));
	}

	async delete(): Promise<void> {
		if (this._interactionId) {
			const ref = { interactionId: this._interactionId, messageId: this.id };
			await this.client.rpc.call('DeleteInteractionMessage', ref);
		} else {
			await this.client.rpc.call('DeleteMessage', this.ref);
		}
	}

	private reaction(emoji: string | Pick<Emoji, 'shortcode' | 'url'>) {
		return typeof emoji === 'string'
			? { ...this.ref, value: emoji, kind: 'unicode' }
			: { ...this.ref, value: emoji.shortcode, kind: 'custom_emoji', imageUrl: emoji.url };
	}
	/** With an emoji such as 👍, or one from `server.emojis`. */
	async react(emoji: string | Pick<Emoji, 'shortcode' | 'url'>): Promise<void> {
		await this.client.rpc.call('AddReaction', this.reaction(emoji));
	}
	/** Takes back the bot's own reaction. */
	async removeReaction(emoji: string | Pick<Emoji, 'shortcode' | 'url'>): Promise<void> {
		await this.client.rpc.call('RemoveReaction', this.reaction(emoji));
	}

	async pin(): Promise<void> {
		await this.client.rpc.call('PinMessage', this.ref);
	}
	async unpin(): Promise<void> {
		await this.client.rpc.call('UnpinMessage', this.ref);
	}

	async startThread(name: string): Promise<ThreadChannel> {
		const thread = await this.client.rpc.call('CreateThread', { ...this.ref, name });
		this.threadId = thread.id;
		return this.client._thread(thread);
	}

	async endPoll(): Promise<void> {
		await this.client.rpc.call('EndPoll', this.ref);
	}
	/** Who picked an option. Not for anonymous polls. */
	fetchVoters(option: string, page: { limit?: number; offset?: number } = {}) {
		return this.client.rpc.call('ListPollVoters', { ...this.ref, option, ...page });
	}

	/** Clicks on this message's buttons and menus. */
	createComponentCollector(
		options?: CollectorOptions<ComponentInteraction>
	): Collector<ComponentInteraction> {
		return new Collector(
			this.client,
			'interactionCreate',
			(i) => ('isComponent' in i && i.isComponent() && i.message?.id === this.id ? i : null),
			{ channelId: this.channelId, messageId: this.id },
			options
		);
	}
	/** The next click, or null when the time is up. */
	awaitComponent(options: AwaitOptions<ComponentInteraction> = {}) {
		return firstOf(this.createComponentCollector({ ...options, max: 1 }));
	}

	override toString(): string {
		return this.content;
	}
}
