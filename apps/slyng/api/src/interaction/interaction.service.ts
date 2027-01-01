import { randomBytes } from 'node:crypto';
import {
	BadRequestException,
	ConflictException,
	ForbiddenException,
	HttpException,
	Injectable,
	Logger,
	NotFoundException,
	ServiceUnavailableException
} from '@nestjs/common';
import {
	hasPermission,
	INTERACTION_ANSWER_MS,
	INTERACTION_LIFE_MS,
	missingPermissions,
	PERMISSION_LABELS,
	Permissions,
	PRIVATE_MESSAGE,
	stringToRecordId,
	WsOp,
	type AvailableCommand,
	type Form,
	type Interaction,
	type InteractionInput,
	type InteractionMessageBody,
	type InteractionResponse,
	type InteractionUpdate,
	type Message,
	type ValueOption
} from '@slyng/types';
import { MemberAccessService } from '../auth/member-access.service';
import { MissingPermission } from '../auth/missing-permission';
import { UserRepository } from '../auth/user.repository';
import { BotDayRepository } from '../bot-access/bot-access.repository';
import { describeError } from '../common/describe-error';
import { BotAccessService, SANDBOX_ONLY } from '../bot-access/bot-access.service';
import { RateLimit } from '../common/rate-limit';
import {
	ChannelParticipantRepository,
	ChannelRepository,
	type ChannelRow
} from '../channel/channel.repository';
import { serializeForWire } from '../common/serialize';
import { ChatGateway } from '../gateway/chat.gateway';
import { MessageRepository } from '../message/message.repository';
import { MessageService } from '../message/message.service';
import { dmRefusal } from '../relation/dm-policy.service';
import { DmRequestService } from '../relation/dm-request.service';
import { RelationService } from '../relation/relation.service';
import { RoleService } from '../role/role.service';
import { ServerRoleRepository } from '../server/server.repository';
import { CommandService } from './command.service';
import { PrivateMessages } from './private-messages';
import {
	clickProblem,
	formProblem,
	isEmpty,
	optionsOf,
	optionsProblem,
	valueProblem,
	type Chosen
} from './validate';

/** One use of a command, button, menu or form, while the bot can still answer it. */
interface Live {
	id: string;
	type: InteractionInput['type'];
	/** What the answer says it answers. */
	name: string;
	bot: string;
	user: string;
	channelId: string;
	serverId?: string;
	state: 'waiting' | 'answering' | 'deferred' | 'answered';
	/** Its time ran out while an answer was on its way. */
	late?: boolean;
	/** What a deferred answer will be. */
	deferredPrivate?: boolean;
	/** The message with the button, for an answer that changes it. */
	source?: string;
	/** `@original`: the first answer. */
	original?: string;
	/** Every message it may change. */
	messages: Set<string>;
	form?: Form;
	formSent?: boolean;
	/** For a submitted form: the interaction that asked for it. */
	parent?: Live;
	timer: NodeJS.Timeout;
}

type Used = Pick<Live, 'name' | 'bot' | 'source' | 'parent'> &
	Partial<Interaction> & {
		/** Permissions the bot can't do without, as a bitmask. */
		needs?: string;
	};
type Update = InteractionUpdate extends infer U
	? U extends InteractionUpdate
		? Omit<U, 'id' | 'channel_id'>
		: never
	: never;

/** Answered ones are kept for follow-ups. Past this, a bot's oldest go. */
const MAX_LIVE_PER_BOT = 2_000;
const FOLLOW_UPS = 50;

@Injectable()
export class InteractionService {
	private readonly logger = new Logger(InteractionService.name);
	private readonly live = new Map<string, Live>();
	private readonly privates = new PrivateMessages();
	private readonly uses = new RateLimit(2, 10);
	private readonly typing = new RateLimit(5, 20);

	constructor(
		private readonly commands: CommandService,
		private readonly messages: MessageService,
		private readonly messageRows: MessageRepository,
		private readonly channels: ChannelRepository,
		private readonly participants: ChannelParticipantRepository,
		private readonly users: UserRepository,
		private readonly roleRows: ServerRoleRepository,
		private readonly access: MemberAccessService,
		private readonly roles: RoleService,
		private readonly relations: RelationService,
		private readonly requests: DmRequestService,
		private readonly gateway: ChatGateway,
		private readonly botAccess: BotAccessService,
		private readonly days: BotDayRepository
	) {}

	// ── From a person ───────────────────────────────────────────────────────

	async use(channelId: string, user: string, input: InteractionInput): Promise<{ id: string }> {
		const limit = input.type === 'autocomplete' ? this.typing : this.uses;
		const wait = limit.take(user);
		if (wait) {
			throw new HttpException({ message: 'Slow down a little.', retry_after: wait / 1000 }, 429);
		}
		const channel = await this.channels.findById(channelId);
		if (!channel || !(await this.canRead(user, channelId))) {
			throw new ForbiddenException('You cannot see this channel');
		}

		const used = await this.check(channel, channelId, user, input);
		if (!(await this.botAccess.canUse(user, used.bot))) {
			throw new ForbiddenException(SANDBOX_ONLY);
		}
		if (!(await this.canRead(used.bot, channelId))) {
			throw new NotFoundException('This bot is no longer here');
		}
		if (!channel.server_id) await this.checkConversation(channelId, user, used.bot, input.type);
		else if (input.type === 'command' && used.needs) {
			const held = await this.roles.computePermissions(
				used.bot,
				stringToRecordId.encode(channel.server_id),
				channelId
			);
			const missing = missingPermissions(held, BigInt(used.needs));
			if (missing.length) {
				const names = missing.map((name) => `"${PERMISSION_LABELS[name]}"`).join(', ');
				throw new ForbiddenException(
					`The bot can't do this here. Its role needs ${missing.length === 1 ? 'the permission' : 'these permissions'}: ${names}`
				);
			}
		}
		if (!this.gateway.isOnline(used.bot)) {
			if (input.type === 'command') this.count(used.bot, 1, 1);
			throw new ServiceUnavailableException('This bot is offline');
		}
		return { id: await this.open(channel, channelId, user, input.type, used) };
	}

	private check(
		channel: ChannelRow,
		channelId: string,
		user: string,
		input: InteractionInput
	): Promise<Used> {
		switch (input.type) {
			case 'command':
			case 'autocomplete':
				return this.checkCommand(channel, channelId, user, input);
			case 'component':
				return this.checkClick(channelId, user, input);
			case 'form':
				return Promise.resolve(this.checkForm(channelId, user, input));
		}
	}

	private async checkCommand(
		channel: ChannelRow,
		channelId: string,
		user: string,
		input: Extract<InteractionInput, { type: 'command' | 'autocomplete' }>
	): Promise<Used> {
		// The same list the person picks from, so nothing can be used that isn't on it.
		const command: AvailableCommand | undefined = (
			await this.commands.available(channelId, user)
		).find((c) => c.id === input.command_id);
		if (!command) throw new NotFoundException('This command is not available here');
		const options = optionsOf(command.options, input.subcommand);
		if (!options) throw new BadRequestException('Pick one of its subcommands');

		const used: Used = {
			name: [command.name, input.subcommand].filter(Boolean).join(' '),
			bot: command.bot_did,
			command_id: command.id,
			command_name: command.name,
			needs: command.bot_permissions,
			subcommand: input.subcommand
		};
		if (input.type === 'autocomplete') {
			if (!options.some((o) => o.name === input.focused && o.autocomplete)) {
				throw new BadRequestException('That option has no suggestions');
			}
			return {
				...used,
				focused: input.focused,
				options: await this.halfWritten(channel, user, options, input)
			};
		}
		const problem =
			optionsProblem(options, input.options) ??
			(await this.unknownIn(channel, channelId, user, options, input.options));
		if (problem) throw new BadRequestException(problem);
		return { ...used, options: input.options };
	}

	/** While someone is still typing, only what already holds up goes along. */
	private async halfWritten(
		channel: ChannelRow,
		user: string,
		options: ValueOption[],
		input: Extract<InteractionInput, { type: 'autocomplete' }>
	): Promise<Chosen[]> {
		const channelId = stringToRecordId.encode(channel.id);
		const kept: Chosen[] = [];
		for (const chosen of input.options) {
			const option = options.find((o) => o.name === chosen.name);
			if (!option || kept.some((k) => k.name === chosen.name)) continue;
			const holds =
				chosen.name === input.focused ||
				(!valueProblem(option, chosen.value) &&
					!(await this.unknownIn(channel, channelId, user, options, [chosen])));
			if (holds) kept.push(chosen);
		}
		return kept;
	}

	/** People, channels and roles have to exist here, and channels be visible to this person. */
	private async unknownIn(
		channel: ChannelRow,
		channelId: string,
		user: string,
		options: ValueOption[],
		chosen: Chosen[]
	): Promise<string | null> {
		const serverId = channel.server_id && stringToRecordId.encode(channel.server_id);
		for (const { name, value } of chosen) {
			const type = options.find((o) => o.name === name)?.type;
			const id = String(value);
			let known = true;
			if (type === 'user') {
				known = serverId
					? await this.access.isMember(id, serverId)
					: await this.access.isParticipant(id, channelId);
			} else if (type === 'channel') {
				const row = id.startsWith('channel:') ? await this.channels.findById(id) : null;
				known =
					!!serverId &&
					!!row?.server_id &&
					stringToRecordId.encode(row.server_id) === serverId &&
					(await this.canRead(user, id));
			} else if (type === 'role') {
				const row = id.startsWith('server_role:') ? await this.roleRows.findById(id) : null;
				known =
					!!serverId &&
					!!row &&
					!row.deleted &&
					stringToRecordId.encode(row.server_id) === serverId;
			}
			if (!known) return `${name} is not a ${type} here`;
		}
		return null;
	}

	private async checkClick(
		channelId: string,
		user: string,
		input: Extract<InteractionInput, { type: 'component' }>
	): Promise<Used> {
		const id = input.message_id;
		let message: Message | null;
		if (id.startsWith(PRIVATE_MESSAGE)) {
			message = this.privates.get(id, { user });
			if (message?.channel_id !== channelId) message = null;
			if (!message) throw new NotFoundException('This message has run out');
		} else {
			const row = id.startsWith('message:') ? await this.messageRows.findById(id) : null;
			if (!row || row.deleted || stringToRecordId.encode(row.channel_id) !== channelId) {
				throw new NotFoundException('Message not found');
			}
			message = serializeForWire(row) as Message;
		}
		const problem = clickProblem(message.components, input.custom_id, input.values);
		if (problem) throw new BadRequestException(problem);
		return {
			name: input.custom_id,
			bot: message.sender_id,
			source: id,
			custom_id: input.custom_id,
			values: input.values,
			message
		};
	}

	private checkForm(
		channelId: string,
		user: string,
		input: Extract<InteractionInput, { type: 'form' }>
	): Used {
		const parent = this.live.get(input.interaction_id);
		if (!parent?.form || parent.user !== user || parent.channelId !== channelId) {
			throw new NotFoundException('This form has run out');
		}
		if (parent.formSent) throw new ConflictException('This form was already sent');
		const problem = formProblem(parent.form, input.fields);
		if (problem) throw new BadRequestException(problem);
		return {
			name: parent.name,
			bot: parent.bot,
			source: parent.source,
			parent,
			custom_id: parent.form.custom_id,
			fields: input.fields
		};
	}

	/** In a direct message, using a command is writing to the bot. */
	private async checkConversation(
		channelId: string,
		user: string,
		bot: string,
		type: Live['type']
	): Promise<void> {
		await this.checkContact(user, bot);
		const channel_id = stringToRecordId.decode(channelId);
		const unanswered = (await this.participants.findMany({ channel_id })).filter(
			(p) => p.state && p.state !== 'accepted'
		);
		if (!unanswered.length) return;
		if (type !== 'command') {
			if (!unanswered.some((p) => p.user_id === user)) return;
			throw new ForbiddenException('Accept the conversation first');
		}
		await this.requests.replied(channelId, user);
	}

	private async checkContact(from: string, to: string): Promise<void> {
		const check = await this.relations.canDM(from, to);
		if (!check.allowed) throw new ForbiddenException(dmRefusal(check.reason));
	}

	/** Hands it to the bot and starts the clock. */
	private async open(
		channel: ChannelRow,
		channelId: string,
		user: string,
		type: Live['type'],
		{ name, bot, source, parent, needs: _needs, ...details }: Used
	): Promise<string> {
		const serverId = channel.server_id && stringToRecordId.encode(channel.server_id);
		const permissions =
			serverId && (await this.roles.computePermissions(user, serverId, channelId));
		if (parent?.formSent) throw new ConflictException('This form was already sent');
		if (parent) parent.formSent = true;

		const id = `interaction:${randomBytes(16).toString('hex')}`;
		const timer = setTimeout(() => this.unanswered(id), INTERACTION_ANSWER_MS);
		timer.unref();
		this.makeRoom(bot);
		this.live.set(id, {
			id,
			type,
			name,
			bot,
			user,
			channelId,
			serverId,
			state: 'waiting',
			source,
			parent,
			messages: new Set(),
			timer
		});
		const interaction: Interaction = {
			id,
			type,
			channel_id: channelId,
			server_id: serverId,
			user_id: user,
			created_at: new Date().toISOString(),
			permissions: permissions?.toString(),
			options: [],
			values: [],
			fields: {},
			...details
		};
		this.gateway.emitToUser(bot, { op: WsOp.INTERACTION_CREATE, d: interaction });
		if (type === 'command') this.count(bot, 1, 0);
		return id;
	}

	private makeRoom(bot: string): void {
		const theirs = [...this.live.values()].filter((l) => l.bot === bot);
		if (theirs.length >= MAX_LIVE_PER_BOT) this.forget(theirs[0]);
	}

	private unanswered(id: string): void {
		const live = this.live.get(id);
		if (!live) return;
		if (live.state === 'answering') live.late = true;
		else if (live.state === 'waiting') this.fail(live);
	}

	private fail(live: Live): void {
		// So that what was typed can be sent again.
		if (live.parent) live.parent.formSent = false;
		this.forget(live);
		this.missed(live);
	}

	private missed(live: Live): void {
		if (live.type === 'command') this.count(live.bot, 0, 1);
		this.tell(live, { status: 'failed' });
	}

	/** For the status page of its makers. Nothing of who it was, or what. */
	private count(bot: string, commands: number, errors: number): void {
		const day = new Date().toISOString().slice(0, 10);
		this.days
			.add(bot, day, commands, errors)
			.catch((err) => this.logger.warn(`Could not count a command: ${describeError(err)}`));
	}

	private forget(live: Live): void {
		clearTimeout(live.timer);
		this.live.delete(live.id);
	}

	private tell(live: Live, update: Update): void {
		this.gateway.emitToUser(live.user, {
			op: WsOp.INTERACTION_UPDATE,
			d: { id: live.id, channel_id: live.channelId, ...update }
		});
	}

	// ── From the bot ────────────────────────────────────────────────────────

	async respond(
		id: string,
		bot: string,
		response: InteractionResponse
	): Promise<{ message?: unknown }> {
		const live = this.mine(id, bot);
		if (live.state !== 'waiting') throw new ConflictException('This was already answered');
		const problem = answerProblem(live, response.type);
		if (problem) throw new BadRequestException(problem);

		live.state = 'answering';
		try {
			const message = await this.answer(live, response);
			this.keep(live, response.type === 'defer' ? 'deferred' : 'answered');
			return message ? { message } : {};
		} catch (err) {
			live.state = 'waiting';
			if (live.late) this.fail(live);
			throw err;
		}
	}

	private keep(live: Live, state: 'deferred' | 'answered'): void {
		live.state = state;
		clearTimeout(live.timer);
		if (live.type === 'autocomplete') return this.forget(live);
		live.timer = setTimeout(() => this.runOut(live), INTERACTION_LIFE_MS);
		live.timer.unref();
	}

	private runOut(live: Live): void {
		this.forget(live);
		if (live.state === 'deferred') this.missed(live);
	}

	private async answer(live: Live, response: InteractionResponse): Promise<unknown> {
		switch (response.type) {
			case 'message': {
				const message = await this.send(live, response.body, response.ephemeral);
				live.original = message.id;
				this.tell(live, { status: 'answered' });
				return message;
			}
			case 'defer':
				await this.checkBot(live, response.ephemeral);
				live.deferredPrivate = response.ephemeral;
				this.tell(live, { status: 'deferred' });
				return;
			case 'update': {
				this.useSource(live);
				const message = await this.change(live, live.source as string, response.body);
				this.tell(live, { status: 'answered' });
				return message;
			}
			case 'defer_update':
				this.useSource(live);
				this.tell(live, { status: 'answered' });
				return;
			case 'form':
				live.form = response.form;
				this.tell(live, { status: 'form', form: response.form, bot_did: live.bot });
				return;
			case 'choices':
				this.tell(live, { status: 'choices', choices: response.choices });
		}
	}

	private useSource(live: Live): void {
		live.original = live.source;
		live.messages.add(live.source as string);
	}

	async followUp(id: string, bot: string, body: InteractionMessageBody, ephemeral: boolean) {
		const live = this.answered(id, bot);
		// The first one after deferring is what the person is waiting for.
		if (live.state === 'deferred') {
			return this.fillIn(live, body, ephemeral || !!live.deferredPrivate);
		}
		if (live.messages.size >= FOLLOW_UPS) {
			throw new HttpException({ message: 'That is enough follow-ups', retry_after: 60 }, 429);
		}
		return this.send(live, body, ephemeral);
	}

	async edit(id: string, bot: string, messageId: string, body: InteractionMessageBody) {
		const live = this.answered(id, bot);
		if (messageId === '@original' && live.state === 'deferred') {
			return this.fillIn(live, body, !!live.deferredPrivate);
		}
		return this.change(live, this.target(live, messageId), body);
	}

	async remove(id: string, bot: string, messageId: string): Promise<void> {
		const live = this.answered(id, bot);
		if (messageId === '@original' && live.state === 'deferred') {
			live.state = 'answered';
			return this.tell(live, { status: 'answered' });
		}
		const target = this.target(live, messageId);
		if (!target.startsWith(PRIVATE_MESSAGE)) await this.messages.delete(target, bot);
		else if (this.privates.get(target, { bot })) {
			this.privates.remove(target);
			this.tell(live, { status: 'private_deleted', message_id: target });
		}
		live.messages.delete(target);
	}

	private async fillIn(live: Live, body: InteractionMessageBody, ephemeral: boolean) {
		live.state = 'answering';
		try {
			const message = await this.send(live, body, ephemeral);
			live.original = message.id;
			live.state = 'answered';
			this.tell(live, { status: 'answered' });
			return message;
		} catch (err) {
			live.state = 'deferred';
			throw err;
		}
	}

	/** Someone else's looks the same as one that isn't there. */
	private mine(id: string, bot: string): Live {
		const live = this.live.get(id);
		if (!live || live.bot !== bot) {
			throw new NotFoundException('This interaction is not there, or its time ran out');
		}
		return live;
	}

	private answered(id: string, bot: string): Live {
		const live = this.mine(id, bot);
		if (live.state === 'waiting') throw new BadRequestException('Answer or defer first');
		if (live.state === 'answering') throw new ConflictException('It is still being answered');
		return live;
	}

	private target(live: Live, messageId: string): string {
		const id = messageId === '@original' ? live.original : messageId;
		if (!id || !live.messages.has(id)) throw new NotFoundException('Message not found');
		return id;
	}

	/** The bot may have lost its place since it was asked. */
	private async checkBot(live: Live, ephemeral: boolean): Promise<void> {
		if (!(await this.canRead(live.bot, live.channelId))) {
			throw new ForbiddenException('The bot cannot see this channel');
		}
		if (!live.serverId) {
			return this.checkContact(live.bot, live.user);
		}
		if (ephemeral) return;
		const permissions = await this.roles.computePermissions(
			live.bot,
			live.serverId,
			live.channelId
		);
		if (!hasPermission(permissions, Permissions.SEND_MESSAGES)) {
			throw new MissingPermission('SEND_MESSAGES');
		}
	}

	private async send(
		live: Live,
		{ content = '', reply_to = [], attachments = [], embeds, components }: InteractionMessageBody,
		ephemeral: boolean
	): Promise<Message> {
		if (isEmpty({ content, attachments, embeds })) {
			throw new BadRequestException('A message needs text, a file or an embed');
		}
		await this.checkBot(live, ephemeral);
		const interaction = { id: live.id, name: live.name, user_id: live.user };
		if (!ephemeral) {
			const row = await this.messages.create(
				live.channelId,
				live.bot,
				content,
				reply_to,
				attachments,
				{ interaction, ...(embeds ? { embeds } : {}), ...(components ? { components } : {}) }
			);
			const message = serializeForWire(row) as Message;
			live.messages.add(message.id);
			return message;
		}

		await this.checkPrivate(live, { attachments, embeds });
		const now = new Date().toISOString();
		const sender = await this.users.findOne({ did: live.bot });
		const message = this.privates.add(
			{
				channel_id: live.channelId,
				sender_id: live.bot,
				sender_instance_url: sender?.syr_instance_url,
				type: 'text',
				content,
				attachments,
				embeds: embeds ?? [],
				components,
				interaction,
				ephemeral: true,
				reactions: [],
				reply_to,
				pinned: false,
				deleted: false,
				created_at: now,
				updated_at: now
			},
			live.user
		);
		live.messages.add(message.id);
		this.tell(live, { status: 'private', message });
		return message;
	}

	/** Parts that aren't there stay as they were. */
	private async change(
		live: Live,
		id: string,
		{ content, attachments, embeds, components }: InteractionMessageBody
	): Promise<unknown> {
		await this.checkBot(live, id.startsWith(PRIVATE_MESSAGE));
		if (!id.startsWith(PRIVATE_MESSAGE)) {
			const row = await this.messageRows.findById(id);
			if (!row || row.deleted) throw new NotFoundException('Message not found');
			if (attachments) throw new BadRequestException('Files cannot be changed afterwards');
			if (content === undefined && !embeds && !components) return serializeForWire(row);
			return serializeForWire(
				await this.messages.update(id, live.bot, { content, embeds, components })
			);
		}
		const old = this.privates.get(id, { bot: live.bot });
		if (!old) throw new NotFoundException('This message has run out');
		await this.checkPrivate(live, { attachments, embeds });
		const parts = {
			...(content === undefined ? {} : { content }),
			...(attachments ? { attachments } : {}),
			...(embeds ? { embeds } : {}),
			...(components ? { components } : {})
		};
		const next = { ...old, ...parts };
		if (isEmpty(next as InteractionMessageBody)) {
			throw new BadRequestException('That would leave the message empty');
		}
		const message = this.privates.change(id, {
			...parts,
			updated_at: new Date().toISOString()
		}) as Message;
		this.tell(live, { status: 'private', message });
		return message;
	}

	/** `MessageService` never sees these, so files and embeds are checked here. */
	private async checkPrivate(
		live: Live,
		parts: Pick<InteractionMessageBody, 'attachments' | 'embeds'>
	): Promise<void> {
		await this.messages.checkParts(await this.channels.findById(live.channelId), live.bot, parts);
	}

	private async canRead(did: string, channelId: string): Promise<boolean> {
		return (await this.access.canReadChannels(did, [channelId])).has(channelId);
	}
}

function answerProblem(live: Live, answer: InteractionResponse['type']): string | null {
	if ((live.type === 'autocomplete') !== (answer === 'choices')) {
		return 'Suggestions, and nothing else, answer an autocomplete';
	}
	if ((answer === 'update' || answer === 'defer_update') && !live.source) {
		return 'There is no message to change';
	}
	if (answer === 'form' && live.type === 'form') return 'A form cannot open another one';
	return null;
}
