import type { Client } from '../client';
import { commandToWire, type Buildable, type CommandData } from '../builders';
import { Collection } from '../collection';
import { SlyngError } from '../errors';
import { idOf, type Ref } from '../message-options';
import { Permissions, type PermissionInput } from '../permissions';
import type * as wire from '../wire';
import { date, Manager, Structure } from './base';
import type { TextChannel } from './channel';
import type { Emoji, Message } from './message';
import type { User } from './user';
import type { VoiceState } from './voice-state';

export type Command = wire.Command;
export type Invite = wire.Invite;
export type Ban = wire.Ban;
export type Override = wire.Override;

const mask = (input: PermissionInput | undefined) =>
	input === undefined ? undefined : Permissions.resolve(input).toString();

export interface Page {
	limit?: number;
	offset?: number;
}

export interface SearchOptions extends Page {
	/** Written by any of these. */
	from?: Ref[];
	/** In any of these channels or threads. */
	in?: Ref[];
	/** Mentions any of these. */
	mentions?: Ref[];
	/** Has any of these in it. */
	has?: ('link' | 'image' | 'video' | 'audio' | 'file' | 'embed' | 'poll')[];
	author?: 'people' | 'bots';
	pinned?: boolean;
	since?: Date;
	until?: Date;
	order?: 'newest' | 'oldest';
	/** `next` of the results before. Unlike `offset`, new messages don't move it. */
	cursor?: string;
}

/** Commands of one server, or the ones that work everywhere. */
export class Commands extends Manager {
	readonly #serverId?: string;

	/** @internal */
	constructor(client: Client, serverId?: string) {
		super(client);
		this.#serverId = serverId;
	}
	/** Replaces them all. */
	async set(commands: Buildable<CommandData>[]): Promise<Command[]> {
		const request = { serverId: this.#serverId, commands: commands.map(commandToWire) };
		return (await this.client.rpc.call('SetCommands', request)).items;
	}
	async fetch(): Promise<Command[]> {
		return (await this.client.rpc.call('ListCommands', { serverId: this.#serverId })).items;
	}
}

// ── Members ────────────────────────────────────────────────────────────────

export class MemberRoles extends Manager {
	/** @internal */
	constructor(private readonly member: Member) {
		super(member.client);
	}
	get ids(): readonly string[] {
		return this.member.roleIds;
	}
	/** The ones that were fetched. See `server.roles.fetch()`. */
	get cache(): Collection<string, Role> {
		const roles = this.member.server?.roles.cache ?? new Collection<string, Role>();
		return roles.filter(({ id }) => this.ids.includes(id));
	}
	has(role: Ref): boolean {
		return this.ids.includes(idOf(role));
	}
	async add(...roles: Ref[]): Promise<void> {
		for (const role of roles) await this.client.rpc.call('AddMemberRole', this.#request(role));
	}
	async remove(...roles: Ref[]): Promise<void> {
		for (const role of roles) await this.client.rpc.call('RemoveMemberRole', this.#request(role));
	}
	#request(role: Ref) {
		return { serverId: this.member.serverId, userId: this.member.id, roleId: idOf(role) };
	}
}

export interface BanOptions {
	reason?: string;
	/** Also delete what they wrote in this many seconds before. */
	deleteMessageSeconds?: number;
}

export class Member extends Structure {
	/** Their DID. */
	readonly id: string;
	readonly serverId: string;
	nickname: string | null = null;
	roleIds: string[] = [];
	joinedAt: Date | null = null;
	timeoutUntil: Date | null = null;
	/** By a moderator, in every call of the server. */
	voiceMuted = false;
	voiceDeafened = false;

	/** @internal */
	constructor(client: Client, data: wire.Member) {
		super(client);
		this.id = data.userId;
		this.serverId = data.serverId;
		this._patch(data);
	}
	/** @internal */
	_patch(data: wire.Member): this {
		this.nickname = data.nickname ?? null;
		this.roleIds = data.roleIds;
		this.joinedAt = date(data.joinedAt) ?? this.joinedAt;
		this.timeoutUntil = date(data.timeoutUntil);
		this.voiceMuted = data.voiceMuted;
		this.voiceDeafened = data.voiceDeafened;
		return this;
	}

	get roles(): MemberRoles {
		return new MemberRoles(this);
	}
	get user(): User {
		return this.client._user(this.id);
	}
	get server(): Server | null {
		return this.client.servers.cache.get(this.serverId) ?? null;
	}
	/** What to call them here. */
	get displayName(): string {
		return this.nickname || this.user.name;
	}
	private get ref() {
		return { serverId: this.serverId, userId: this.id };
	}

	async kick(reason?: string): Promise<void> {
		await this.client.rpc.call('KickMember', { ...this.ref, reason });
	}
	async ban({ reason, deleteMessageSeconds }: BanOptions = {}): Promise<void> {
		const request = { ...this.ref, reason, deleteSeconds: deleteMessageSeconds };
		await this.client.rpc.call('BanMember', request);
	}
	/** Stops them from writing for this many milliseconds. Null ends it early. */
	async timeout(ms: number | null, reason?: string): Promise<void> {
		if (ms === null) await this.client.rpc.call('RemoveTimeout', this.ref);
		else {
			const seconds = Math.ceil(ms / 1000);
			await this.client.rpc.call('TimeoutMember', { ...this.ref, seconds, reason });
		}
	}
	/** Nobody hears them in this server's calls until you undo it. They can still show a picture. */
	async setMute(on = true): Promise<void> {
		await this.client.rpc.call('SetMemberMute', { ...this.ref, on });
	}
	/** They hear and see nobody in this server's calls until you undo it. */
	async setDeaf(on = true): Promise<void> {
		await this.client.rpc.call('SetMemberDeaf', { ...this.ref, on });
	}
	/** Deletes what they wrote in the whole server in the last so many seconds. */
	async purge(seconds: number): Promise<void> {
		await this.client.rpc.call('PurgeMessages', { ...this.ref, seconds });
	}

	/** Mentions them when put in a message. */
	override toString(): string {
		return `<@${this.id}>`;
	}
}

export class ServerMembers extends Manager {
	/** Those the bot came across. `fetch()` gets more. */
	readonly cache = new Collection<string, Member>();

	/** @internal */
	constructor(private readonly server: Server) {
		super(server.client);
	}
	/** @internal */
	_add(data: wire.Member): Member {
		const known = this.cache.get(data.userId);
		if (known) return known._patch(data);
		const member = new Member(this.client, data);
		this.cache.set(member.id, member);
		return member;
	}

	/** The bot itself. */
	get me(): Member | null {
		return (this.client.user && this.cache.get(this.client.user.id)) ?? null;
	}

	fetch(id: string): Promise<Member>;
	/** `query` looks in ids and nicknames. */
	fetch(options?: Page & { query?: string }): Promise<Collection<string, Member>>;
	async fetch(what: string | (Page & { query?: string }) = {}) {
		const serverId = this.server.id;
		const request = typeof what === 'string' ? { query: what } : what;
		const { items } = await this.client.rpc.call('ListMembers', { serverId, ...request });
		const found = new Collection(items.map((m) => [m.userId, this._add({ ...m, serverId })]));
		if (typeof what !== 'string') return found;
		const member = found.get(what);
		if (!member) throw new SlyngError('not_found', `${what} is not in this server`, 'ListMembers');
		return member;
	}

	async kick(user: Ref, reason?: string): Promise<void> {
		const request = { serverId: this.server.id, userId: idOf(user), reason };
		await this.client.rpc.call('KickMember', request);
	}
	/** Also works for someone who isn't in the server. */
	async ban(user: Ref, { reason, deleteMessageSeconds }: BanOptions = {}): Promise<void> {
		await this.client.rpc.call('BanMember', {
			serverId: this.server.id,
			userId: idOf(user),
			reason,
			deleteSeconds: deleteMessageSeconds
		});
	}
	async unban(user: Ref): Promise<void> {
		await this.client.rpc.call('UnbanMember', { serverId: this.server.id, userId: idOf(user) });
	}
	async fetchBans(options: Page & { query?: string } = {}): Promise<Ban[]> {
		const request = { serverId: this.server.id, ...options };
		return (await this.client.rpc.call('ListBans', request)).items;
	}
}

// ── Roles ──────────────────────────────────────────────────────────────────

export interface RoleOptions {
	name?: string;
	color?: string;
	allow?: PermissionInput;
	deny?: PermissionInput;
}
/** @internal */
export const roleToWire = ({ name, color, allow, deny }: RoleOptions) => ({
	name,
	color,
	permissionsAllow: mask(allow),
	permissionsDeny: mask(deny)
});

export class Role extends Structure {
	readonly id: string;
	serverId = '';
	name = '';
	color: string | null = null;
	position = 0;
	allow = new Permissions();
	deny = new Permissions();
	/** The one everybody has. */
	isDefault = false;
	/** Only the id is known. See `server.roles.fetch()`. */
	partial = true;

	/** @internal */
	constructor(client: Client, id: string) {
		super(client);
		this.id = id;
	}
	/** @internal */
	_patch(data: wire.Role): this {
		this.serverId = data.serverId;
		this.name = data.name;
		this.color = data.color ?? null;
		this.position = data.position;
		this.allow = new Permissions(BigInt(data.permissionsAllow || 0));
		this.deny = new Permissions(BigInt(data.permissionsDeny || 0));
		this.isDefault = data.isDefault;
		this.partial = false;
		return this;
	}
	async edit(changes: RoleOptions): Promise<this> {
		const request = { roleId: this.id, ...roleToWire(changes) };
		return this._patch(await this.client.rpc.call('UpdateRole', request));
	}
	async delete(): Promise<void> {
		await this.client.rpc.call('DeleteRole', { roleId: this.id });
	}
	override toString(): string {
		return this.name || this.id;
	}
}

export class ServerRoles extends Manager {
	/** Filled by `fetch()`, and kept up to date from then on. */
	readonly cache = new Collection<string, Role>();

	/** @internal */
	constructor(private readonly server: Server) {
		super(server.client);
	}
	/** @internal */
	_add(data: wire.Role): Role {
		const role = this.cache.get(data.id) ?? new Role(this.client, data.id);
		this.cache.set(role.id, role);
		return role._patch(data);
	}
	async fetch(): Promise<Collection<string, Role>> {
		const { items } = await this.client.rpc.call('ListRoles', { serverId: this.server.id });
		this.cache.clear();
		for (const role of items) this._add(role);
		return this.cache;
	}
	async create(options: RoleOptions & { name: string }): Promise<Role> {
		const request = { serverId: this.server.id, ...roleToWire(options) };
		return this._add(await this.client.rpc.call('CreateRole', request));
	}
}

// ── Channels ───────────────────────────────────────────────────────────────

export class Category extends Structure {
	readonly id: string;
	readonly serverId: string;
	name = '';
	position = 0;

	/** @internal */
	constructor(client: Client, data: wire.Category) {
		super(client);
		this.id = data.id;
		this.serverId = data.serverId;
		this._patch(data);
	}
	/** @internal */
	_patch(data: wire.Category): this {
		this.name = data.name;
		this.position = data.position;
		return this;
	}
	async setName(name: string): Promise<this> {
		return this._patch(await this.client.rpc.call('UpdateCategory', { categoryId: this.id, name }));
	}
	async delete(): Promise<void> {
		await this.client.rpc.call('DeleteCategory', { categoryId: this.id });
	}
}

export class ServerCategories extends Manager {
	/** Filled by `fetch()`, and kept up to date from then on. */
	readonly cache = new Collection<string, Category>();

	/** @internal */
	constructor(private readonly server: Server) {
		super(server.client);
	}
	/** @internal */
	_add(data: wire.Category): Category {
		const known = this.cache.get(data.id);
		if (known) return known._patch(data);
		const category = new Category(this.client, data);
		this.cache.set(category.id, category);
		return category;
	}
	async fetch(): Promise<Collection<string, Category>> {
		const { items } = await this.client.rpc.call('ListCategories', { serverId: this.server.id });
		this.cache.clear();
		for (const category of items) this._add(category);
		return this.cache;
	}
	async create(name: string): Promise<Category> {
		const request = { serverId: this.server.id, name };
		return this._add(await this.client.rpc.call('CreateCategory', request));
	}
}

export class ServerChannels extends Manager {
	/** @internal */
	constructor(private readonly server: Server) {
		super(server.client);
	}
	/** Every channel here that the bot can read. */
	get cache(): Collection<string, TextChannel> {
		return this.client.channels.cache.filter((channel) => channel.serverId === this.server.id);
	}
	async fetch(): Promise<Collection<string, TextChannel>> {
		const { items } = await this.client.rpc.call('ListChannels', { serverId: this.server.id });
		return new Collection(items.map((channel) => [channel.id, this.client._channel(channel)]));
	}
	async create(options: {
		name: string;
		type?: 'text' | 'voice';
		category?: Ref;
	}): Promise<TextChannel> {
		const { name, type, category } = options;
		const categoryId = category && idOf(category);
		const request = { serverId: this.server.id, name, type, categoryId };
		return this.client._channel(await this.client.rpc.call('CreateChannel', request));
	}
	/** Puts the channels in this order, all of them in the same category or in none. */
	async setOrder(channels: Ref[], category?: Ref): Promise<void> {
		const categoryId = category && idOf(category);
		const request = { serverId: this.server.id, ids: channels.map(idOf), categoryId };
		await this.client.rpc.call('ReorderChannels', request);
	}
}

// ── The server ─────────────────────────────────────────────────────────────

export class ServerInvites extends Manager {
	/** @internal */
	constructor(private readonly server: Server) {
		super(server.client);
	}
	async fetch(): Promise<Invite[]> {
		return (await this.client.rpc.call('ListInvites', { serverId: this.server.id })).items;
	}
	create(
		options: { maxUses?: number; expiresInSeconds?: number; label?: string } = {}
	): Promise<Invite> {
		const { maxUses, expiresInSeconds: expiresIn, label } = options;
		const request = { serverId: this.server.id, maxUses, expiresIn, label };
		return this.client.rpc.call('CreateInvite', request);
	}
	async delete(code: string): Promise<void> {
		await this.client.rpc.call('DeleteInvite', { serverId: this.server.id, code });
	}
}

export class ServerEmojis extends Manager {
	/** @internal */
	constructor(private readonly server: Server) {
		super(server.client);
	}
	/** By shortcode. Give one to `message.react()`. */
	async fetch(): Promise<Collection<string, Emoji>> {
		const { items } = await this.client.rpc.call('ListEmojis', { serverId: this.server.id });
		return new Collection(items.map((emoji) => [emoji.shortcode, emoji]));
	}
}

export interface OverrideOptions {
	/** The channel or category it is for. The whole server when left out. */
	scope?: { type: 'channel' | 'category'; id: string };
	target: { type: 'role' | 'user'; id: string };
	allow?: PermissionInput;
	deny?: PermissionInput;
}

export class ServerOverrides extends Manager {
	/** @internal */
	constructor(private readonly server: Server) {
		super(server.client);
	}
	async fetch(): Promise<Override[]> {
		return (await this.client.rpc.call('ListOverrides', { serverId: this.server.id })).items;
	}
	set({ scope, target, allow = 0n, deny = 0n }: OverrideOptions): Promise<Override> {
		return this.client.rpc.call('SetOverride', {
			serverId: this.server.id,
			scopeType: scope?.type ?? 'server',
			scopeId: scope?.id,
			targetType: target.type,
			targetId: target.id,
			allow: mask(allow),
			deny: mask(deny)
		});
	}
	async delete(override: Ref): Promise<void> {
		const request = { serverId: this.server.id, overrideId: idOf(override) };
		await this.client.rpc.call('DeleteOverride', request);
	}
}

export interface ServerEdit {
	name?: string;
	iconUrl?: string;
	bannerUrl?: string;
	description?: string;
}

export class Server extends Structure {
	readonly id: string;
	name = '';
	iconUrl: string | null = null;
	bannerUrl: string | null = null;
	description: string | null = null;
	ownerId = '';
	memberCount = 0;
	createdAt: Date | null = null;

	readonly channels = new ServerChannels(this);
	readonly categories = new ServerCategories(this);
	readonly members = new ServerMembers(this);
	readonly roles = new ServerRoles(this);
	readonly invites = new ServerInvites(this);
	readonly emojis = new ServerEmojis(this);
	readonly overrides = new ServerOverrides(this);
	readonly commands: Commands;

	/** @internal */
	constructor(client: Client, data: wire.Server) {
		super(client);
		this.id = data.id;
		this.commands = new Commands(client, data.id);
		this._patch(data);
	}
	/** @internal */
	_patch(data: wire.Server): this {
		this.name = data.name;
		this.iconUrl = data.iconUrl ?? null;
		this.bannerUrl = data.bannerUrl ?? null;
		this.description = data.description ?? null;
		this.ownerId = data.ownerId;
		this.memberCount = data.memberCount;
		this.createdAt = date(data.createdAt);
		return this;
	}

	get voiceStates(): Collection<string, VoiceState> {
		return this.client.voiceStates.filter((state) => state.serverId === this.id);
	}

	async edit(changes: ServerEdit): Promise<this> {
		return this._patch(
			await this.client.rpc.call('UpdateServer', { serverId: this.id, ...changes })
		);
	}
	async leave(): Promise<void> {
		await this.client.rpc.call('LeaveServer', { serverId: this.id });
	}
	/** What the bot may do in the server as a whole. */
	async fetchMyPermissions(): Promise<Permissions> {
		const { permissions } = await this.client.rpc.call('GetMyPermissions', { serverId: this.id });
		return new Permissions(BigInt(permissions));
	}
	/** One page of results. `next` is there when there are more. */
	async searchMessages(
		query: string,
		{ from, in: channels, mentions, has, since, until, ...rest }: SearchOptions = {}
	): Promise<Message[] & { next?: string }> {
		const { items, next } = await this.client.rpc.call('SearchMessages', {
			serverId: this.id,
			query,
			senderIds: from?.map(idOf) ?? [],
			channelIds: channels?.map(idOf) ?? [],
			mentions: mentions?.map(idOf) ?? [],
			has: has ?? [],
			since: since?.toISOString(),
			until: until?.toISOString(),
			...rest
		});
		return Object.assign(
			items.map((message) => this.client._message(message)),
			{ next }
		);
	}

	override toString(): string {
		return this.name;
	}
}
