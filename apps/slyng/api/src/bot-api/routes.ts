import { status } from '@grpc/grpc-js';
import { CallError, fromHttp } from './errors';
import type { HttpReply, ReplyLimits } from './loopback';
import {
	fromBody,
	fromCommand,
	fromParts,
	fromResponse,
	items,
	list,
	toCommand,
	toRole,
	toUser,
	type Fields
} from './wire';

/** Calls the HTTP API as this bot. Throws what the bot should see when it refuses. */
export interface Api {
	readonly did: string;
	send(call: string, body?: unknown): Promise<unknown>;
	/** For the few that go on after a refusal. */
	attempt(call: string, body?: unknown, limits?: ReplyLimits): Promise<HttpReply>;
}

/** What each rpc is over HTTP: the call, its body, and the reply as the proto has it. */
export type Route = (request: Fields, api: Api) => Promise<Fields>;

// ── Building addresses ──────────────────────────────────────────────────────
//
// Everything in an address comes from the bot, so each part has to look like
// the id it stands for. `@me` in place of a person or `..` in place of a
// server would otherwise reach a route the rpc has nothing to do with.

type Kind =
	| 'server'
	| 'channel'
	| 'message'
	| 'channel_category'
	| 'server_role'
	| 'permission_override'
	| 'upload'
	| 'interaction';

const PLAIN = /^[\w-]{1,128}$/;
const DID = /^did:[a-z0-9]+:[\w.:-]{1,256}$/;

function checked(field: string, value: unknown, ok: (text: string) => boolean): string {
	if (typeof value === 'string' && ok(value)) return encodeURIComponent(value);
	throw new CallError(
		status.INVALID_ARGUMENT,
		value === undefined || value === '' ? `${field} is missing` : `${field} is not valid`
	);
}
const isId = (kind: string) => (text: string) =>
	text.startsWith(`${kind}:`) && PLAIN.test(text.slice(kind.length + 1));

const id = (r: Fields, field: string, kind: Kind) => checked(field, r[field], isId(kind));
const server = (r: Fields) => id(r, 'server_id', 'server');
const channel = (r: Fields) => id(r, 'channel_id', 'channel');
const message = (r: Fields) => id(r, 'message_id', 'message');
const user = (r: Fields) => checked('user_id', r.user_id, (text) => DID.test(text));
const interaction = (r: Fields) => id(r, 'interaction_id', 'interaction');
const answer = (r: Fields) =>
	checked(
		'message_id',
		r.message_id || '@original',
		(text) => text === '@original' || isId('message')(text) || isId('private')(text)
	);

function query(values: Fields): string {
	const params = new URLSearchParams();
	for (const [name, value] of Object.entries(values)) {
		if (value !== undefined) params.set(name, String(value));
	}
	const text = params.toString();
	return text && `?${text}`;
}
const page = (r: Fields) => ({ limit: r.limit ?? 50, offset: r.offset ?? 0 });

/** A list as it goes into an address, or nothing if it's empty. */
const joined = (value: unknown) => list(value).join(',') || undefined;

const only = (r: Fields, ...names: string[]): Fields =>
	Object.fromEntries(names.filter((n) => r[n] !== undefined).map((n) => [n, r[n]]));

// ── The kinds of replies ────────────────────────────────────────────────────

type Text = (r: Fields) => string;
type Body = (r: Fields) => unknown;

const nothing =
	(call: Text, body?: Body): Route =>
	async (r, api) => {
		await api.send(call(r), body?.(r));
		return {};
	};
const one =
	(call: Text, body?: Body, shape = (row: Fields) => row): Route =>
	async (r, api) =>
		shape((await api.send(call(r), body?.(r))) as Fields);
const many =
	(call: Text, body?: Body, shape = (row: Fields) => row): Route =>
	async (r, api) => {
		const reply = await api.send(call(r), body?.(r));
		// Pages come as `{ items, total }`, the rest as a plain list.
		if (Array.isArray(reply)) return { items: list(reply).map(shape) };
		const { items: rows, total, next } = (reply ?? {}) as Fields;
		return { items: list(rows).map(shape), total, next };
	};

/** What another server may say about one person. */
const MAX_PROFILE = 256 * 1024;

async function profile(did: string, api: Api): Promise<Fields> {
	const here = await api.attempt(`GET /public/profile/${encodeURIComponent(did)}`);
	if (here.status === 200) return toUser(did, ((here.data ?? {}) as Fields).data as Fields);

	// Hosted elsewhere: ask their own server, through the media proxy, which
	// knows which addresses are safe to call.
	const known = (await api.send(`GET /users/resolve${query({ q: did })}`)) as Fields;
	if (!known.registered) throw new CallError(status.NOT_FOUND, 'User not found');
	const fetched = async (url: unknown) => {
		if (typeof url !== 'string') return null;
		const limits = { maxReply: MAX_PROFILE, countFor: api.did };
		const reply = await api
			.attempt(`GET /proxy${query({ url })}`, undefined, limits)
			// Too big or cut off: as good as no profile.
			.catch(() => null);
		if (reply?.status === 429) throw fromHttp(reply);
		return (reply?.data ?? null) as Fields | null;
	};
	const home = String(known.syr_instance_url ?? '').replace(/\/$/, '');
	const manifest = home && (await fetched(`${home}/.well-known/syr/${encodeURIComponent(did)}`));
	const endpoints = (manifest && manifest.endpoints) as Fields | undefined;
	const theirs = await fetched(endpoints?.profile);
	const data = theirs?.data as Fields | undefined;
	// A home server only speaks for its own people.
	return toUser(did, data?.did === did ? data : {});
}

export const ROUTES: Record<string, Route> = {
	GetMe: (_, api) => profile(api.did, api),
	GetEnvironment: one(
		() => 'GET /bots/@me/environment',
		undefined,
		({ kind, name }) => ({ kind, sandbox_name: name })
	),
	GetUser: async (r, api) => profile(decodeURIComponent(user(r)), api),

	ListServers: many(() => 'GET /servers/@me'),
	GetServer: one((r) => `GET /servers/${server(r)}`),
	UpdateServer: one(
		(r) => `PATCH /servers/${server(r)}`,
		(r) => only(r, 'name', 'icon_url', 'banner_url', 'description')
	),
	LeaveServer: nothing((r) => `DELETE /servers/${server(r)}/members/@me`),

	ListChannels: many((r) => `GET /servers/${server(r)}/channels`),
	CreateChannel: one(
		(r) => `POST /servers/${server(r)}/channels`,
		(r) => only(r, 'name', 'type', 'category_id')
	),
	UpdateChannel: one(
		(r) => `PATCH /channels/${channel(r)}`,
		(r) => only(r, 'name', 'topic', 'category_id', 'slow_mode_seconds')
	),
	DeleteChannel: nothing((r) => `DELETE /channels/${channel(r)}`),
	ReorderChannels: nothing(
		(r) => `POST /servers/${server(r)}/channels/reorder`,
		(r) => ({ channelIds: r.ids, categoryId: r.category_id })
	),
	ListCategories: many((r) => `GET /servers/${server(r)}/categories`),
	CreateCategory: one(
		(r) => `POST /servers/${server(r)}/categories`,
		(r) => only(r, 'name')
	),
	UpdateCategory: one(
		(r) => `PATCH /categories/${id(r, 'category_id', 'channel_category')}`,
		(r) => only(r, 'name')
	),
	DeleteCategory: nothing((r) => `DELETE /categories/${id(r, 'category_id', 'channel_category')}`),

	OpenDirectMessage: async (r, api) => {
		const recipient_id = decodeURIComponent(user(r));
		const opened = (await api.send('POST /users/@me/channels', { recipient_id })) as Fields;
		return { ...opened, other_user_id: recipient_id };
	},
	ListDirectMessages: many(() => 'GET /users/@me/channels'),

	ListMessages: many(
		(r) => `GET /channels/${channel(r)}/messages${query(only(r, 'limit', 'before', 'after'))}`
	),
	SearchMessages: many(
		(r) =>
			`GET /servers/${server(r)}/messages/search${query({
				q: r.query ?? '',
				...page(r),
				sender_id: joined(r.sender_ids),
				channel_id: joined(r.channel_ids),
				mentions: joined(r.mentions),
				has: joined(r.has),
				...only(r, 'author', 'pinned', 'since', 'until', 'order', 'cursor')
			})}`
	),
	GetMessage: one((r) => `GET /channels/${channel(r)}/messages/${message(r)}`),
	SendMessage: one(
		(r) => `POST /channels/${channel(r)}/messages`,
		(r) => fromBody(r.body)
	),
	EditMessage: one((r) => `PATCH /channels/${channel(r)}/messages/${message(r)}`, fromParts),
	DeleteMessage: nothing((r) => `DELETE /channels/${channel(r)}/messages/${message(r)}`),
	PurgeMessages: nothing(
		(r) => `POST /servers/${server(r)}/members/${user(r)}/purge`,
		(r) => ({ delete_seconds: r.seconds ?? 0 })
	),
	AddReaction: nothing(
		(r) => `POST /channels/${channel(r)}/messages/${message(r)}/reactions`,
		(r) => ({ kind: 'unicode', ...only(r, 'value', 'kind', 'image_url') })
	),
	RemoveReaction: nothing(
		(r) => `DELETE /channels/${channel(r)}/messages/${message(r)}/reactions`,
		(r) => only(r, 'value')
	),
	ListPins: many((r) => `GET /channels/${channel(r)}/pins`),
	PinMessage: nothing(
		(r) => `POST /channels/${channel(r)}/pins`,
		(r) => ({ message_id: decodeURIComponent(message(r)) })
	),
	UnpinMessage: nothing((r) => `DELETE /channels/${channel(r)}/pins/${message(r)}`),

	CreatePoll: one(
		(r) => `POST /channels/${channel(r)}/polls`,
		(r) => ({
			multiple: false,
			anonymous: false,
			...only(r, 'question', 'options', 'multiple', 'anonymous', 'hours')
		})
	),
	EndPoll: nothing((r) => `POST /channels/${channel(r)}/polls/${message(r)}/end`),
	VotePoll: nothing(
		(r) => `PUT /channels/${channel(r)}/polls/${message(r)}/vote`,
		(r) => ({ options: r.options })
	),
	ListPollVoters: many(
		(r) =>
			`GET /channels/${channel(r)}/polls/${message(r)}/voters${query({ option: r.option ?? '', ...page(r) })}`
	),

	ListThreads: many((r) => `GET /channels/${channel(r)}/threads?limit=100`),
	CreateThread: one(
		(r) => `POST /channels/${channel(r)}/threads`,
		(r) => only(r, 'message_id', 'name')
	),
	UpdateThread: one(
		(r) => `PATCH /channels/${id(r, 'thread_id', 'channel')}/thread`,
		(r) => only(r, 'name', 'archived')
	),

	ListMembers: many((r) => `GET /servers/${server(r)}/members${query({ ...page(r), q: r.query })}`),
	KickMember: nothing(
		(r) => `DELETE /servers/${server(r)}/members/${user(r)}${query({ reason: r.reason })}`
	),
	BanMember: nothing(
		(r) => `POST /servers/${server(r)}/bans`,
		(r) => ({ user_id: decodeURIComponent(user(r)), ...only(r, 'reason', 'delete_seconds') })
	),
	UnbanMember: nothing((r) => `DELETE /servers/${server(r)}/bans/${user(r)}`),
	ListBans: many((r) => `GET /servers/${server(r)}/bans${query({ ...page(r), q: r.query })}`),
	TimeoutMember: nothing(
		(r) => `PUT /servers/${server(r)}/members/${user(r)}/timeout`,
		(r) => only(r, 'seconds', 'reason')
	),
	RemoveTimeout: nothing((r) => `DELETE /servers/${server(r)}/members/${user(r)}/timeout`),
	SetMemberMute: nothing(
		(r) => `${r.on ? 'PUT' : 'DELETE'} /servers/${server(r)}/members/${user(r)}/mute`
	),
	SetMemberDeaf: nothing(
		(r) => `${r.on ? 'PUT' : 'DELETE'} /servers/${server(r)}/members/${user(r)}/deafen`
	),

	ListRoles: many((r) => `GET /servers/${server(r)}/roles`, undefined, toRole),
	CreateRole: one(
		(r) => `POST /servers/${server(r)}/roles`,
		(r) => only(r, 'name', 'color', 'permissions_allow', 'permissions_deny'),
		toRole
	),
	UpdateRole: one(
		(r) => `PATCH /roles/${id(r, 'role_id', 'server_role')}`,
		(r) => only(r, 'name', 'color', 'permissions_allow', 'permissions_deny'),
		toRole
	),
	DeleteRole: nothing((r) => `DELETE /roles/${id(r, 'role_id', 'server_role')}`),
	AddMemberRole: nothing(
		(r) => `POST /servers/${server(r)}/members/${user(r)}/roles/${id(r, 'role_id', 'server_role')}`
	),
	RemoveMemberRole: nothing(
		(r) =>
			`DELETE /servers/${server(r)}/members/${user(r)}/roles/${id(r, 'role_id', 'server_role')}`
	),
	GetMyPermissions: async (r, api) => {
		if (!r.channel_id) {
			const mine = (await api.send(`GET /servers/${server(r)}/members/@me/permissions`)) as Fields;
			return { permissions: mine.permissions };
		}
		const wanted = decodeURIComponent(channel(r));
		const found = list(await api.send(`GET /servers/${server(r)}/channels`)).find(
			(c) => c.id === wanted
		);
		if (!found) throw new CallError(status.NOT_FOUND, 'Channel not found');
		return { permissions: found.my_permissions };
	},
	ListOverrides: many((r) => `GET /servers/${server(r)}/overrides`),
	SetOverride: one(
		(r) => `PUT /servers/${server(r)}/overrides`,
		(r) => ({
			allow: '0',
			deny: '0',
			...only(r, 'scope_type', 'scope_id', 'target_type', 'target_id', 'allow', 'deny')
		})
	),
	DeleteOverride: nothing(
		(r) => `DELETE /servers/${server(r)}/overrides/${id(r, 'override_id', 'permission_override')}`
	),

	ListInvites: many((r) => `GET /servers/${server(r)}/invites?limit=200`),
	CreateInvite: one(
		(r) => `POST /servers/${server(r)}/invites`,
		(r) => only(r, 'max_uses', 'expires_in', 'label')
	),
	DeleteInvite: nothing(
		(r) =>
			`DELETE /servers/${server(r)}/invites/${checked('code', r.code, (text) => PLAIN.test(text))}`
	),

	ListEmojis: async (r, api) =>
		items(((await api.send(`GET /servers/${server(r)}/emojis`)) as Fields).data),

	StartUpload: one(
		() => 'POST /uploads/presign',
		(r) => only(r, 'filename', 'mime_type', 'size', 'channel_id')
	),
	FinishUpload: one(
		(r) => `PATCH /uploads/${id(r, 'upload_id', 'upload')}/finalize`,
		(r) => only(r, 'width', 'height'),
		(reply) => {
			if (reply.status === 'finalizing') {
				throw new CallError(status.UNAVAILABLE, 'The file is not there yet. Try again.');
			}
			return reply;
		}
	),

	SetCommands: many(
		(r) => `PUT ${commands(r)}`,
		(r) => ({ commands: list(r.commands).map(fromCommand) }),
		toCommand
	),
	ListCommands: many((r) => `GET ${commands(r)}`, undefined, toCommand),

	RespondToInteraction: one((r) => `POST /interactions/${interaction(r)}/respond`, fromResponse),
	SendFollowUp: one(
		(r) => `POST /interactions/${interaction(r)}/messages`,
		(r) => {
			const { body, ephemeral } = (r.message ?? {}) as Fields;
			return { body: fromBody(body), ephemeral: !!ephemeral };
		}
	),
	EditInteractionMessage: one(
		(r) => `PATCH /interactions/${interaction(r)}/messages/${answer(r)}`,
		(r) => ({ body: fromBody(r.body) })
	),
	DeleteInteractionMessage: nothing(
		(r) => `DELETE /interactions/${interaction(r)}/messages/${answer(r)}`
	),

	GetVoiceToken: one(
		() => 'POST /voice/token',
		(r) => ({
			channel_id: r.channel_id ?? '',
			public_key: r.public_key ?? '',
			pq_key_hash: r.pq_key_hash
		})
	),
	ListVoiceStates: async (r, api) => {
		const calls = (await api.send(`GET /servers/${server(r)}/voice-states`)) as Fields;
		return { items: Object.values(calls ?? {}).flatMap(list) };
	},

	GetKey: one(() => 'GET /bots/@me/key', undefined, toKey),
	StartKey: one(() => 'POST /bots/@me/key/challenge'),
	RegisterKey: one(
		() => 'POST /bots/@me/key',
		(r) => ({ proof: json('proof', r.proof) }),
		toKey
	),
	RequestGrant: one(
		() => 'POST /grant-requests',
		(r) => json('request', r.request)
	),
	GetGrantAnswer: one(
		(r) =>
			`GET /grant-requests/${checked('id', r.id, (text) => /^sha256-[\w-]{43}$/.test(text))}/answer`
	)
};

function toKey({ key, site }: Fields): Fields {
	return { ...(key as Fields | null), site };
}

/** Something signed comes as text, so that it gets here exactly as it was signed. */
function json(field: string, value: unknown): unknown {
	try {
		return JSON.parse(String(value));
	} catch {
		throw new CallError(status.INVALID_ARGUMENT, `${field} is not valid`);
	}
}

function commands(r: Fields): string {
	return r.server_id === undefined ? '/commands' : `/servers/${server(r)}/commands`;
}
