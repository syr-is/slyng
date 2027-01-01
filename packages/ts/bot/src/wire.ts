// Made from src/bot-proto.ts by scripts/generate-types.mjs.
export interface Empty {}
export interface ClientFrame {
	hello?: Hello;
	heartbeat?: Heartbeat;
	presence?: SetPresence;
	typing?: StartTyping;
	voice?: SetVoiceState;
}
export interface Hello {
	sessionId?: string;
	lastSequence?: number;
}
export interface Heartbeat {}
export interface SetPresence {
	status: string;
	customStatus?: string;
	customEmoji?: string;
}
export interface StartTyping {
	channelId: string;
}
export interface SetVoiceState {
	channelId?: string;
	selfMute?: boolean;
	selfDeaf?: boolean;
	hasCamera?: boolean;
	hasScreen?: boolean;
	inCall?: boolean;
}
export interface ServerFrame {
	sequence: number;
	ready?: Ready;
	heartbeat?: Heartbeat;
	resumed?: Resumed;
	disconnected?: Disconnected;
	messageCreate?: Message;
	messageUpdate?: Message;
	messageDelete?: MessageRef;
	reactionAdd?: ReactionEvent;
	reactionRemove?: ReactionEvent;
	pinAdd?: PinEvent;
	pinRemove?: PinEvent;
	pollUpdate?: PollEvent;
	typingStart?: TypingEvent;
	threadUpdate?: ThreadEvent;
	channelCreate?: Channel;
	channelUpdate?: Channel;
	channelDelete?: DeletedEvent;
	categoryCreate?: Category;
	categoryUpdate?: Category;
	categoryDelete?: DeletedEvent;
	roleCreate?: Role;
	roleUpdate?: Role;
	roleDelete?: DeletedEvent;
	memberUpdate?: Member;
	memberRemove?: MemberRef;
	presenceUpdate?: Presence;
	userUpdate?: UserRef;
	serverCreate?: Server;
	serverUpdate?: Server;
	serverDelete?: ServerRef;
	invitesUpdate?: ServerRef;
	emojisUpdate?: ServerRef;
	overridesUpdate?: ServerRef;
	voiceStateUpdate?: VoiceStateEvent;
	userIdChange?: UserIdChange;
	interactionCreate?: Interaction;
	grantUpdate?: GrantUpdate;
	viaBot?: string;
}
export interface Ready {
	sessionId: string;
	user: User | null;
	servers: Server[];
	channels: Channel[];
	presences: Presence[];
	voiceStates: VoiceState[];
	environment: Environment | null;
}
export interface Environment {
	kind: string;
	sandboxName?: string;
}
export interface Resumed {}
export interface UserIdChange {
	from: string;
	to: string;
}
export interface Disconnected {
	reason: string;
	reconnect: boolean;
}
export interface ReactionEvent {
	channelId: string;
	messageId: string;
	userId: string;
	value: string;
	kind?: string;
	imageUrl?: string;
}
export interface PinEvent {
	channelId: string;
	messageId: string;
	pinnedBy?: string;
	pinnedAt?: string;
}
export interface PollEvent {
	channelId: string;
	messageId: string;
	pollResults?: PollResults;
	endsAt?: string;
}
export interface TypingEvent {
	channelId: string;
	userId: string;
}
export interface ThreadEvent {
	thread: Thread | null;
	senderId?: string;
}
export interface DeletedEvent {
	id: string;
	serverId: string;
}
export interface VoiceStateEvent {
	action: string;
	state: VoiceState | null;
}
export interface UserRef {
	userId: string;
}
export interface ServerRef {
	serverId: string;
}
export interface ChannelRef {
	channelId: string;
}
export interface CategoryRef {
	categoryId: string;
}
export interface RoleRef {
	roleId: string;
}
export interface MessageRef {
	channelId: string;
	messageId: string;
}
export interface MemberRef {
	serverId: string;
	userId: string;
}
export interface OverrideRef {
	serverId: string;
	overrideId: string;
}
export interface InviteRef {
	serverId: string;
	code: string;
}
export interface User {
	id: string;
	username?: string;
	displayName?: string;
	avatarUrl?: string;
	bio?: string;
	bot: boolean;
}
export interface Presence {
	userId: string;
	status: string;
	customStatus?: string;
	customEmoji?: string;
}
export interface Server {
	id: string;
	name: string;
	iconUrl?: string;
	bannerUrl?: string;
	description?: string;
	ownerId: string;
	memberCount: number;
	createdAt: string;
}
export interface ServerList {
	items: Server[];
}
export interface UpdateServerRequest {
	serverId: string;
	name?: string;
	iconUrl?: string;
	bannerUrl?: string;
	description?: string;
}
export interface Member {
	serverId: string;
	userId: string;
	nickname?: string;
	roleIds: string[];
	joinedAt?: string;
	timeoutUntil?: string;
	voiceMuted: boolean;
	voiceDeafened: boolean;
}
export interface MemberList {
	items: Member[];
	total: number;
}
export interface ListMembersRequest {
	serverId: string;
	limit?: number;
	offset?: number;
	query?: string;
}
export interface MemberReasonRequest {
	serverId: string;
	userId: string;
	reason?: string;
}
export interface BanMemberRequest {
	serverId: string;
	userId: string;
	reason?: string;
	deleteSeconds?: number;
}
export interface TimeoutMemberRequest {
	serverId: string;
	userId: string;
	seconds: number;
	reason?: string;
}
export interface SetMemberVoiceRequest {
	serverId: string;
	userId: string;
	on: boolean;
}
export interface Ban {
	userId: string;
	bannedBy: string;
	bannedAt: string;
	reason?: string;
}
export interface BanList {
	items: Ban[];
	total: number;
}
export interface Channel {
	id: string;
	type: string;
	name?: string;
	topic?: string;
	serverId?: string;
	categoryId?: string;
	position: number;
	slowModeSeconds?: number;
	lastMessageAt?: string;
	createdAt: string;
	otherUserId?: string;
	parentId?: string;
}
export interface ChannelList {
	items: Channel[];
}
export interface CreateChannelRequest {
	serverId: string;
	name: string;
	type?: string;
	categoryId?: string;
}
export interface UpdateChannelRequest {
	channelId: string;
	name?: string;
	topic?: string;
	categoryId?: string;
	slowModeSeconds?: number;
}
export interface ReorderRequest {
	serverId: string;
	ids: string[];
	categoryId?: string;
}
export interface Category {
	id: string;
	serverId: string;
	name: string;
	position: number;
}
export interface CategoryList {
	items: Category[];
}
export interface CreateCategoryRequest {
	serverId: string;
	name: string;
}
export interface UpdateCategoryRequest {
	categoryId: string;
	name: string;
}
export interface Thread {
	id: string;
	parentId: string;
	rootMessageId?: string;
	name: string;
	createdBy: string;
	messageCount: number;
	lastMessageAt?: string;
	activeUntil: string;
}
export interface ThreadList {
	items: Thread[];
}
export interface CreateThreadRequest {
	channelId: string;
	messageId: string;
	name: string;
}
export interface UpdateThreadRequest {
	threadId: string;
	name?: string;
	archived?: boolean;
}
export interface Message {
	id: string;
	channelId: string;
	senderId: string;
	type: string;
	content: string;
	replyTo: string[];
	attachments: Attachment[];
	embeds: Embed[];
	components: ComponentRow[];
	reactions: Reaction[];
	poll?: Poll;
	pollResults?: PollResults;
	thread?: Thread;
	interaction?: MessageInteraction;
	pinned: boolean;
	deleted: boolean;
	ephemeral: boolean;
	editedAt?: string;
	createdAt: string;
	mentions: string[];
	missing?: string;
	viaBot?: string;
	actionId?: string;
}
export interface MessageList {
	items: Message[];
	next?: string;
}
export interface MessageInteraction {
	id: string;
	name: string;
	userId: string;
}
export interface Attachment {
	url: string;
	filename: string;
	mimeType: string;
	size: number;
	width?: number;
	height?: number;
}
export interface Embed {
	title?: string;
	description?: string;
	url?: string;
	color?: string;
	thumbnailUrl?: string;
	imageUrl?: string;
	authorName?: string;
	authorIconUrl?: string;
	footer?: string;
	timestamp?: string;
	fields: EmbedField[];
	siteName?: string;
	embedUrl?: string;
}
export interface EmbedField {
	name: string;
	value: string;
	inline: boolean;
}
export interface Reaction {
	value: string;
	count: number;
	me: boolean;
	kind?: string;
	imageUrl?: string;
}
export interface ListMessagesRequest {
	channelId: string;
	limit?: number;
	before?: string;
	after?: string;
}
export interface SearchMessagesRequest {
	serverId: string;
	query: string;
	limit?: number;
	offset?: number;
	senderIds: string[];
	channelIds: string[];
	mentions: string[];
	has: string[];
	author?: string;
	pinned?: boolean;
	since?: string;
	until?: string;
	order?: string;
	cursor?: string;
}
export interface SendMessageRequest {
	channelId: string;
	body: MessageBody | null;
}
export interface MessageBody {
	content?: string;
	replyTo: string[];
	attachments: Attachment[];
	embeds: Embed[];
	components: ComponentRow[];
	clearEmbeds: boolean;
	clearComponents: boolean;
}
export interface EditMessageRequest {
	channelId: string;
	messageId: string;
	content?: string;
	embeds: Embed[];
	components: ComponentRow[];
	clearEmbeds: boolean;
	clearComponents: boolean;
}
export interface PurgeMessagesRequest {
	serverId: string;
	userId: string;
	seconds: number;
}
export interface ReactionRequest {
	channelId: string;
	messageId: string;
	value: string;
	kind?: string;
	imageUrl?: string;
}
export interface Poll {
	question: string;
	options: PollOption[];
	multiple: boolean;
	anonymous: boolean;
	endsAt: string;
}
export interface PollOption {
	id: string;
	text: string;
}
export interface PollResults {
	counts: PollCount[];
	voters: number;
}
export interface PollCount {
	option: string;
	count: number;
}
export interface CreatePollRequest {
	channelId: string;
	question: string;
	options: string[];
	multiple: boolean;
	anonymous: boolean;
	hours: number;
}
export interface ListPollVotersRequest {
	channelId: string;
	messageId: string;
	option: string;
	limit?: number;
	offset?: number;
}
export interface VotePollRequest {
	channelId: string;
	messageId: string;
	options: string[];
}
export interface PollVoter {
	userId: string;
	createdAt: string;
}
export interface PollVoterList {
	items: PollVoter[];
	total: number;
}
export interface StartUploadRequest {
	filename: string;
	mimeType: string;
	size: number;
	channelId?: string;
}
export interface StartUploadResponse {
	uploadId: string;
	signedUrl: string;
	finalUrl: string;
	maxBytes: number;
}
export interface FinishUploadRequest {
	uploadId: string;
	width?: number;
	height?: number;
}
export interface Role {
	id: string;
	serverId: string;
	name: string;
	color?: string;
	position: number;
	permissionsAllow: string;
	permissionsDeny: string;
	isDefault: boolean;
}
export interface RoleList {
	items: Role[];
}
export interface CreateRoleRequest {
	serverId: string;
	name: string;
	color?: string;
	permissionsAllow?: string;
	permissionsDeny?: string;
}
export interface UpdateRoleRequest {
	roleId: string;
	name?: string;
	color?: string;
	permissionsAllow?: string;
	permissionsDeny?: string;
}
export interface MemberRoleRequest {
	serverId: string;
	userId: string;
	roleId: string;
}
export interface PermissionsRequest {
	serverId: string;
	channelId?: string;
}
export interface PermissionsResponse {
	permissions: string;
}
export interface Override {
	id: string;
	serverId: string;
	scopeType: string;
	scopeId?: string;
	targetType: string;
	targetId: string;
	allow: string;
	deny: string;
}
export interface OverrideList {
	items: Override[];
}
export interface SetOverrideRequest {
	serverId: string;
	scopeType: string;
	scopeId?: string;
	targetType: string;
	targetId: string;
	allow: string;
	deny: string;
}
export interface Invite {
	code: string;
	serverId: string;
	createdBy: string;
	expiresAt?: string;
	maxUses: number;
	uses: number;
	label?: string;
}
export interface InviteList {
	items: Invite[];
}
export interface CreateInviteRequest {
	serverId: string;
	maxUses?: number;
	expiresIn?: number;
	label?: string;
}
export interface Emoji {
	id: string;
	shortcode: string;
	url: string;
}
export interface EmojiList {
	items: Emoji[];
}
export interface Command {
	id: string;
	serverId?: string;
	name: string;
	description: string;
	options: CommandOption[];
	requiredPermissions?: string;
	directMessages?: boolean;
	botPermissions?: string;
}
export interface CommandOption {
	type: string;
	name: string;
	description: string;
	required: boolean;
	choices: CommandChoice[];
	autocomplete: boolean;
	min?: number;
	max?: number;
	options: CommandOption[];
}
export interface CommandChoice {
	name: string;
	value: OptionValue | null;
}
export interface OptionValue {
	text?: string;
	number?: number;
	boolean?: boolean;
}
export interface CommandScope {
	serverId?: string;
}
export interface SetCommandsRequest {
	serverId?: string;
	commands: Command[];
}
export interface CommandList {
	items: Command[];
}
export interface ComponentRow {
	components: Component[];
}
export interface Component {
	type: string;
	customId?: string;
	disabled: boolean;
	label?: string;
	style?: string;
	url?: string;
	emoji?: string;
	placeholder?: string;
	options: SelectOption[];
	minValues?: number;
	maxValues?: number;
}
export interface SelectOption {
	label: string;
	value: string;
	description?: string;
	emoji?: string;
	selected: boolean;
}
export interface Form {
	customId: string;
	title: string;
	fields: FormField[];
}
export interface FormField {
	customId: string;
	label: string;
	style: string;
	placeholder?: string;
	value?: string;
	required?: boolean;
	minLength?: number;
	maxLength?: number;
}
export interface Interaction {
	id: string;
	type: string;
	channelId: string;
	serverId?: string;
	userId: string;
	createdAt: string;
	permissions?: string;
	commandId?: string;
	commandName?: string;
	subcommand?: string;
	options: InteractionOption[];
	focused?: string;
	customId?: string;
	values: string[];
	message?: Message;
	fields: Record<string, string>;
}
export interface InteractionOption {
	name: string;
	value: OptionValue | null;
}
export interface InteractionResponse {
	interactionId: string;
	message?: InteractionMessage;
	defer?: DeferMessage;
	update?: InteractionMessage;
	deferUpdate?: Empty;
	form?: Form;
	choices?: Choices;
}
export interface InteractionMessage {
	body: MessageBody | null;
	ephemeral: boolean;
}
export interface DeferMessage {
	ephemeral: boolean;
}
export interface Choices {
	items: CommandChoice[];
}
export interface InteractionResponseResult {
	message?: Message;
}
export interface FollowUpRequest {
	interactionId: string;
	message: InteractionMessage | null;
}
export interface EditInteractionMessageRequest {
	interactionId: string;
	messageId?: string;
	body: MessageBody | null;
}
export interface InteractionMessageRef {
	interactionId: string;
	messageId?: string;
}
export interface VoiceState {
	userId: string;
	channelId?: string;
	serverId?: string;
	selfMute: boolean;
	selfDeaf: boolean;
	hasCamera: boolean;
	hasScreen: boolean;
	serverMute: boolean;
	serverDeaf: boolean;
}
export interface VoiceStateList {
	items: VoiceState[];
}
export interface VoiceTokenRequest {
	channelId: string;
	publicKey: string;
	pqKeyHash: string;
}
export interface VoiceTokenResponse {
	token: string;
	url: string;
}
export interface BotKey {
	key?: string;
	site: string;
	grantId?: string;
}
export interface KeyChallenge {
	challenge: string;
	site: string;
}
export interface RegisterKeyRequest {
	proof: string;
}
export interface GrantRequest {
	request: string;
}
export interface GrantRequestRef {
	id: string;
	url: string;
}
export interface GrantAnswer {
	answer?: GrantUpdate;
}
export interface GrantUpdate {
	state: string;
	request?: string;
	grant?: string;
	statement?: string;
	grantId?: string;
	expiresAt?: string;
	code?: string;
}
export interface Methods {
	GetMe: [Empty, User];
	GetEnvironment: [Empty, Environment];
	GetUser: [UserRef, User];
	ListServers: [Empty, ServerList];
	GetServer: [ServerRef, Server];
	UpdateServer: [UpdateServerRequest, Server];
	LeaveServer: [ServerRef, Empty];
	ListChannels: [ServerRef, ChannelList];
	CreateChannel: [CreateChannelRequest, Channel];
	UpdateChannel: [UpdateChannelRequest, Channel];
	DeleteChannel: [ChannelRef, Empty];
	ReorderChannels: [ReorderRequest, Empty];
	ListCategories: [ServerRef, CategoryList];
	CreateCategory: [CreateCategoryRequest, Category];
	UpdateCategory: [UpdateCategoryRequest, Category];
	DeleteCategory: [CategoryRef, Empty];
	OpenDirectMessage: [UserRef, Channel];
	ListDirectMessages: [Empty, ChannelList];
	ListMessages: [ListMessagesRequest, MessageList];
	SearchMessages: [SearchMessagesRequest, MessageList];
	GetMessage: [MessageRef, Message];
	SendMessage: [SendMessageRequest, Message];
	EditMessage: [EditMessageRequest, Message];
	DeleteMessage: [MessageRef, Empty];
	PurgeMessages: [PurgeMessagesRequest, Empty];
	AddReaction: [ReactionRequest, Empty];
	RemoveReaction: [ReactionRequest, Empty];
	ListPins: [ChannelRef, MessageList];
	PinMessage: [MessageRef, Empty];
	UnpinMessage: [MessageRef, Empty];
	CreatePoll: [CreatePollRequest, Message];
	EndPoll: [MessageRef, Empty];
	ListPollVoters: [ListPollVotersRequest, PollVoterList];
	VotePoll: [VotePollRequest, Empty];
	ListThreads: [ChannelRef, ThreadList];
	CreateThread: [CreateThreadRequest, Thread];
	UpdateThread: [UpdateThreadRequest, Thread];
	ListMembers: [ListMembersRequest, MemberList];
	KickMember: [MemberReasonRequest, Empty];
	BanMember: [BanMemberRequest, Empty];
	UnbanMember: [MemberRef, Empty];
	ListBans: [ListMembersRequest, BanList];
	TimeoutMember: [TimeoutMemberRequest, Empty];
	RemoveTimeout: [MemberRef, Empty];
	SetMemberMute: [SetMemberVoiceRequest, Empty];
	SetMemberDeaf: [SetMemberVoiceRequest, Empty];
	ListRoles: [ServerRef, RoleList];
	CreateRole: [CreateRoleRequest, Role];
	UpdateRole: [UpdateRoleRequest, Role];
	DeleteRole: [RoleRef, Empty];
	AddMemberRole: [MemberRoleRequest, Empty];
	RemoveMemberRole: [MemberRoleRequest, Empty];
	GetMyPermissions: [PermissionsRequest, PermissionsResponse];
	ListOverrides: [ServerRef, OverrideList];
	SetOverride: [SetOverrideRequest, Override];
	DeleteOverride: [OverrideRef, Empty];
	ListInvites: [ServerRef, InviteList];
	CreateInvite: [CreateInviteRequest, Invite];
	DeleteInvite: [InviteRef, Empty];
	ListEmojis: [ServerRef, EmojiList];
	StartUpload: [StartUploadRequest, StartUploadResponse];
	FinishUpload: [FinishUploadRequest, Attachment];
	SetCommands: [SetCommandsRequest, CommandList];
	ListCommands: [CommandScope, CommandList];
	RespondToInteraction: [InteractionResponse, InteractionResponseResult];
	SendFollowUp: [FollowUpRequest, Message];
	EditInteractionMessage: [EditInteractionMessageRequest, Message];
	DeleteInteractionMessage: [InteractionMessageRef, Empty];
	GetVoiceToken: [VoiceTokenRequest, VoiceTokenResponse];
	ListVoiceStates: [ServerRef, VoiceStateList];
	GetKey: [Empty, BotKey];
	StartKey: [Empty, KeyChallenge];
	RegisterKey: [RegisterKeyRequest, BotKey];
	RequestGrant: [GrantRequest, GrantRequestRef];
	GetGrantAnswer: [GrantRequestRef, GrantAnswer];
}
