import type { CallName } from '@slyng/key-trees';
import type { Client } from './client';
import { identityOf, type BotGrant } from './grants';
import { bodyToWire, editToWire, idOf, type MessageOptions, type Ref } from './message-options';
import type { Request } from './rpc';
import { signCall, type Identity, type Place } from './signing';
import type { FetchMessagesOptions, ChannelEdit } from './structures/channel';
import { Message, type Emoji } from './structures/message';
import {
	roleToWire,
	type BanOptions,
	type RoleOptions,
	type ServerEdit
} from './structures/server';
import type * as wire from './wire';

/**
 * A channel, or its id. For one the bot can't see itself, say which server it is in.
 * Without that it counts as a direct message.
 */
export type ChannelRef = Ref | { readonly id: string; readonly serverId: string | null };
/** A message, or what is needed to find it again. */
export interface MessageRef {
	readonly id: string;
	readonly channelId: string;
	/** Needed to edit it. Changes with every edit. */
	readonly actionId?: string | null;
}
/** A message sent for a person. Only bots as themselves can use embeds and buttons. */
export type TextOptions = Omit<MessageOptions, 'embeds' | 'components'>;

type Call = <M extends CallName>(
	method: M,
	request: Request<wire.Methods[M][0]>,
	place?: Place
) => Promise<wire.Methods[M][1]>;

/** What can be set up for someone in a role. */
export type RoleLook = Pick<RoleOptions, 'name' | 'color'>;

/**
 * Does things for someone, as far as they allowed it: `client.as(grant)`. Everything
 * is signed with the key of that grant. What isn't covered throws a `GrantError`.
 */
export class Acting {
	/** The DID of the person. */
	readonly id: string;
	/** Messages, reactions and threads, in servers and direct messages. */
	readonly channels: ActingChannels;
	/** Their conversations. */
	readonly directs: ActingDirects;
	/** Members, channels and roles of servers. */
	readonly servers: ActingServers;

	/** @internal */
	constructor(client: Client, grant: BotGrant) {
		const identity: Identity = identityOf(grant);
		const call: Call = (method, request, place) =>
			client.rpc.call(method, request, () => signCall(method, request, identity, place));
		this.id = grant.did;
		this.channels = new ActingChannels(client, call);
		this.directs = new ActingDirects(call);
		this.servers = new ActingServers(call);
	}
}

class ActingChannels {
	readonly #client: Client;
	readonly #call: Call;

	constructor(client: Client, call: Call) {
		this.#client = client;
		this.#call = call;
	}

	#serverOf(channel: ChannelRef): string | null {
		if (typeof channel !== 'string' && 'serverId' in channel) return channel.serverId;
		return this.#client.channels.cache.get(idOf(channel))?.serverId ?? null;
	}
	#at({ id, channelId }: MessageRef) {
		return { ref: { channelId, messageId: id }, place: { serverId: this.#serverOf(channelId) } };
	}
	/** Not kept: it may be in a place that the bot itself can't see. */
	#message = (data: wire.Message) => new Message(this.#client, data);

	async send(channel: ChannelRef, message: string | TextOptions): Promise<Message> {
		const channelId = idOf(channel);
		const visible = this.#client.channels.cache.has(channelId);
		const body = await bodyToWire(this.#client.rpc, visible ? channelId : undefined, message);
		const place = { serverId: this.#serverOf(channel) };
		return this.#message(await this.#call('SendMessage', { channelId, body }, place));
	}
	/** Only what this bot sent for them. Gives back the message as it is now. */
	async edit(message: MessageRef, content: string): Promise<Message> {
		const { ref, place } = this.#at(message);
		const edit = { ...ref, ...editToWire(content) };
		const edits = message.actionId ?? null;
		return this.#message(await this.#call('EditMessage', edit, { ...place, edits }));
	}
	/** Only what this bot sent for them. */
	async delete(message: MessageRef): Promise<void> {
		const { ref, place } = this.#at(message);
		await this.#call('DeleteMessage', ref, place);
	}
	/** Somebody else's message, as a moderator. */
	async remove(message: MessageRef): Promise<void> {
		const { ref, place } = this.#at(message);
		await this.#call('DeleteMessage', ref, { ...place, action: 'messages.moderate' });
	}
	async pin(message: MessageRef): Promise<void> {
		const { ref, place } = this.#at(message);
		await this.#call('PinMessage', ref, place);
	}
	async unpin(message: MessageRef): Promise<void> {
		const { ref, place } = this.#at(message);
		await this.#call('UnpinMessage', ref, place);
	}

	/** With an emoji such as 👍, or one from `server.emojis`. */
	async react(message: MessageRef, emoji: string | Pick<Emoji, 'shortcode' | 'url'>) {
		const { ref, place } = this.#at(message);
		const reaction =
			typeof emoji === 'string'
				? { value: emoji, kind: 'unicode' }
				: { value: emoji.shortcode, kind: 'custom_emoji', imageUrl: emoji.url };
		await this.#call('AddReaction', { ...ref, ...reaction }, place);
	}
	async removeReaction(message: MessageRef, emoji: string | Pick<Emoji, 'shortcode'>) {
		const { ref, place } = this.#at(message);
		const value = typeof emoji === 'string' ? emoji : emoji.shortcode;
		await this.#call('RemoveReaction', { ...ref, value }, place);
	}
	/** Their vote in a poll, by the ids of the options. An empty list takes it back. */
	async vote(message: MessageRef, options: string[]): Promise<void> {
		const { ref, place } = this.#at(message);
		await this.#call('VotePoll', { ...ref, options }, place);
	}

	startThread(message: MessageRef, name: string): Promise<wire.Thread> {
		const { ref, place } = this.#at(message);
		return this.#call('CreateThread', { ...ref, name }, place);
	}
	editThread(
		thread: ChannelRef,
		changes: { name?: string; archived?: boolean }
	): Promise<wire.Thread> {
		const place = { serverId: this.#serverOf(thread) };
		return this.#call('UpdateThread', { threadId: idOf(thread), ...changes }, place);
	}

	/** What they can read, as far as the bot can too. Encrypted messages are left out. */
	async fetchMessages(channel: ChannelRef, options: FetchMessagesOptions = {}) {
		const { limit, before, after } = options;
		const { items } = await this.#call(
			'ListMessages',
			{
				channelId: idOf(channel),
				limit,
				before: before && idOf(before),
				after: after && idOf(after)
			},
			{ serverId: this.#serverOf(channel) }
		);
		return items.map(this.#message);
	}
	async fetchMessage(message: MessageRef): Promise<Message> {
		const { ref, place } = this.#at(message);
		return this.#message(await this.#call('GetMessage', ref, place));
	}
	async fetchPins(channel: ChannelRef): Promise<Message[]> {
		const place = { serverId: this.#serverOf(channel) };
		const { items } = await this.#call('ListPins', { channelId: idOf(channel) }, place);
		return items.map(this.#message);
	}
}

class ActingDirects {
	readonly #call: Call;
	constructor(call: Call) {
		this.#call = call;
	}
	/** Their direct messages and groups that aren't encrypted. */
	async fetch(): Promise<wire.Channel[]> {
		return (await this.#call('ListDirectMessages', {})).items;
	}
	/** The conversation with this person, which is new if there was none. */
	open(user: Ref): Promise<wire.Channel> {
		return this.#call('OpenDirectMessage', { userId: idOf(user) });
	}
}

class ActingServers {
	readonly #call: Call;
	constructor(call: Call) {
		this.#call = call;
	}
	/** The ones where the bot is too. */
	async fetch(): Promise<wire.Server[]> {
		return (await this.#call('ListServers', {})).items;
	}

	async kick(server: Ref, member: Ref, reason?: string): Promise<void> {
		await this.#call('KickMember', { serverId: idOf(server), userId: idOf(member), reason });
	}
	async ban(server: Ref, member: Ref, options: BanOptions = {}): Promise<void> {
		const { reason, deleteMessageSeconds: deleteSeconds } = options;
		const request = { serverId: idOf(server), userId: idOf(member), reason, deleteSeconds };
		await this.#call('BanMember', request);
	}
	async unban(server: Ref, user: Ref): Promise<void> {
		await this.#call('UnbanMember', { serverId: idOf(server), userId: idOf(user) });
	}
	/** Stops them from writing for this many milliseconds. Null ends it early. */
	async timeout(server: Ref, member: Ref, ms: number | null, reason?: string): Promise<void> {
		const ref = { serverId: idOf(server), userId: idOf(member) };
		if (ms === null) await this.#call('RemoveTimeout', ref);
		else await this.#call('TimeoutMember', { ...ref, seconds: Math.ceil(ms / 1000), reason });
	}

	edit(server: Ref, changes: ServerEdit): Promise<wire.Server> {
		return this.#call('UpdateServer', { serverId: idOf(server), ...changes });
	}
	createChannel(
		server: Ref,
		channel: { name: string; type?: 'text' | 'voice'; category?: Ref }
	): Promise<wire.Channel> {
		const { category, ...rest } = channel;
		const categoryId = category && idOf(category);
		return this.#call('CreateChannel', { serverId: idOf(server), ...rest, categoryId });
	}
	editChannel(server: Ref, channel: Ref, changes: ChannelEdit): Promise<wire.Channel> {
		const { category, ...rest } = changes;
		const categoryId = category === undefined ? undefined : category ? idOf(category) : '';
		const request = { channelId: idOf(channel), ...rest, categoryId };
		return this.#call('UpdateChannel', request, { serverId: idOf(server) });
	}
	async deleteChannel(server: Ref, channel: Ref): Promise<void> {
		await this.#call('DeleteChannel', { channelId: idOf(channel) }, { serverId: idOf(server) });
	}
	/** In this order, from the top, in one category or outside all of them. */
	async orderChannels(server: Ref, channels: Ref[], category?: Ref): Promise<void> {
		const categoryId = category && idOf(category);
		const request = { serverId: idOf(server), ids: channels.map(idOf), categoryId };
		await this.#call('ReorderChannels', request);
	}
	createCategory(server: Ref, name: string): Promise<wire.Category> {
		return this.#call('CreateCategory', { serverId: idOf(server), name });
	}
	renameCategory(server: Ref, category: Ref, name: string): Promise<wire.Category> {
		const request = { categoryId: idOf(category), name };
		return this.#call('UpdateCategory', request, { serverId: idOf(server) });
	}
	async deleteCategory(server: Ref, category: Ref): Promise<void> {
		const request = { categoryId: idOf(category) };
		await this.#call('DeleteCategory', request, { serverId: idOf(server) });
	}
	/** Roles without permissions: those would still be there after the grant ends. */
	createRole(server: Ref, role: RoleLook & { name: string }): Promise<wire.Role> {
		return this.#call('CreateRole', { serverId: idOf(server), ...roleToWire(role) });
	}
	editRole(server: Ref, role: Ref, changes: RoleLook): Promise<wire.Role> {
		const request = { roleId: idOf(role), ...roleToWire(changes) };
		return this.#call('UpdateRole', request, { serverId: idOf(server) });
	}
	async deleteRole(server: Ref, role: Ref): Promise<void> {
		await this.#call('DeleteRole', { roleId: idOf(role) }, { serverId: idOf(server) });
	}
}
