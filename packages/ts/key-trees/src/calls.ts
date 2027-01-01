import { isInServers } from './abilities.js';
import {
	memberBody,
	messageBody,
	type ActionBody,
	type MemberChange,
	type SentMessage
} from './signing.js';

/** What a target can name. A field of the request holds each of them. */
export const TARGET_FIELDS = {
	server: 'server_id',
	channel: 'channel_id',
	message: 'message_id',
	member: 'user_id',
	category: 'category_id',
	role: 'role_id'
} as const;
export type TargetName = keyof typeof TARGET_FIELDS;

export interface CallSpec {
	/** The abilities it can be done with. Which ones fit depends on the place. */
	actions: string[];
	/** Which of the things that the ability covers. */
	kind: string;
	/** What it is about, apart from the server, which is always named if there is one. */
	target: TargetName[];
	/** The fields of the request that are signed. Sending any other is refused. */
	fields: string[];
}

const MESSAGE = ['content', 'attachments', 'embeds', 'components', 'reply_to'];
const READ = ['messages.read', 'dms.read'];
const call = (
	actions: string | string[],
	kind: string,
	target: TargetName[] = [],
	fields: string[] = []
): CallSpec => ({ actions: [actions].flat(), kind, target, fields });

/**
 * Every call of the bot API that can be done for someone. The site and bots both
 * work out from this what is signed. What isn't here can't be done for anyone.
 */
export const CALLS = {
	SendMessage: call(['messages.send', 'dms.send'], 'send', ['channel'], MESSAGE),
	EditMessage: call(['messages.send', 'dms.send'], 'edit', ['channel', 'message'], MESSAGE),
	// Their own, which this bot sent for them, or somebody else's.
	DeleteMessage: call(['messages.send', 'dms.send', 'messages.moderate'], 'delete', [
		'channel',
		'message'
	]),
	PinMessage: call('messages.moderate', 'pin', ['channel', 'message']),
	UnpinMessage: call('messages.moderate', 'unpin', ['channel', 'message']),

	// The field `kind` of a reaction is signed as `type`.
	AddReaction: call('reactions.add', 'add', ['channel', 'message'], ['value', 'type', 'image_url']),
	RemoveReaction: call('reactions.remove', 'remove', ['channel', 'message'], ['value']),
	VotePoll: call('reactions.vote', 'vote', ['channel', 'message'], ['options']),

	CreateThread: call('threads.manage', 'create', ['channel', 'message'], ['name']),
	UpdateThread: call('threads.manage', 'update', ['channel'], ['name', 'archived']),

	ListMessages: call(READ, 'list', ['channel'], ['limit', 'before', 'after']),
	GetMessage: call(READ, 'get', ['channel', 'message']),
	ListPins: call(READ, 'pins', ['channel']),
	ListDirectMessages: call('dms.read', 'conversations'),
	OpenDirectMessage: call('dms.send', 'open', ['member']),

	KickMember: call('members.moderate', 'kick', ['member'], ['reason']),
	BanMember: call('members.moderate', 'ban', ['member'], ['reason', 'delete_seconds']),
	UnbanMember: call('members.moderate', 'unban', ['member']),
	TimeoutMember: call('members.moderate', 'timeout', ['member'], ['reason', 'seconds']),
	RemoveTimeout: call('members.moderate', 'end_timeout', ['member']),

	ListServers: call('servers.read', 'list'),
	UpdateServer: call(
		'servers.manage',
		'update_server',
		[],
		['name', 'icon_url', 'banner_url', 'description']
	),
	CreateChannel: call('servers.manage', 'create_channel', [], ['name', 'type', 'category_id']),
	UpdateChannel: call(
		'servers.manage',
		'update_channel',
		['channel'],
		['name', 'topic', 'category_id', 'slow_mode_seconds']
	),
	DeleteChannel: call('servers.manage', 'delete_channel', ['channel']),
	ReorderChannels: call('servers.manage', 'reorder_channels', [], ['ids', 'category_id']),
	CreateCategory: call('servers.manage', 'create_category', [], ['name']),
	UpdateCategory: call('servers.manage', 'update_category', ['category'], ['name']),
	DeleteCategory: call('servers.manage', 'delete_category', ['category']),
	CreateRole: call(
		'servers.manage',
		'create_role',
		[],
		['name', 'color', 'permissions_allow', 'permissions_deny']
	),
	UpdateRole: call(
		'servers.manage',
		'update_role',
		['role'],
		['name', 'color', 'permissions_allow', 'permissions_deny']
	),
	DeleteRole: call('servers.manage', 'delete_role', ['role'])
} satisfies Record<string, CallSpec>;
export type CallName = keyof typeof CALLS;

/** The abilities that fit, best first. None if it can't be done there. */
export const actionsFor = (name: CallName, inServer: boolean): string[] =>
	CALLS[name].actions.filter((action) =>
		inServer ? !action.startsWith('dms.') : !isInServers(action)
	);

/**
 * The body that is signed, from the fields of the request. `edits` is only for
 * editing: the action behind the message as it is now.
 */
export function callBody(
	name: CallName,
	request: Record<string, unknown>,
	edits: string | null = null
): ActionBody {
	const { actions, kind, fields }: CallSpec = CALLS[name];
	if (name === 'SendMessage') return messageBody(request as SentMessage);
	if (name === 'EditMessage') return messageBody(request as SentMessage, { edits });
	if (actions.includes('members.moderate')) return memberBody(kind as MemberChange, request);
	const given = { ...request };
	if (name === 'AddReaction') given.type = request.kind ?? 'unicode';
	// Over HTTP it is in the address, where everything is text.
	if (given.limit !== undefined) given.limit = String(given.limit);
	return {
		...Object.fromEntries(
			fields.filter((field) => given[field] !== undefined).map((field) => [field, given[field]])
		),
		kind
	};
}
