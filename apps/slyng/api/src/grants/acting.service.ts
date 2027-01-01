import {
	type CallHandler,
	type ExecutionContext,
	Injectable,
	Logger,
	type NestInterceptor,
	NotFoundException,
	type OnModuleInit
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
	actionsFor,
	callBody,
	callFromHeader,
	CALLS,
	TARGET_FIELDS,
	type CallName,
	type SignedCall
} from '@slyng/key-trees';
import { SignedCallSchema } from '@slyng/key-trees/verify';
import { stringToRecordId, type PermissionName } from '@slyng/types';
import type { RecordId } from 'surrealdb';
import { mergeMap, type Observable } from 'rxjs';
import { ActingGate, SIGNABLE_KEY } from '../auth/acting-gate';
import type { AuthedRequest, AuthedUser } from '../auth/authed-request';
import { MemberAccessService } from '../auth/member-access.service';
import { REQUIRE_PERMISSION_KEY } from '../auth/require-permission.decorator';
import { ChannelRepository } from '../channel/channel.repository';
import { acting } from '../common/acting';
import { describeError } from '../common/describe-error';
import { BotRepository } from '../integration/integration.repository';
import { MessageRepository } from '../message/message.repository';
import { ServerMemberRepository, ServerRoleRepository } from '../server/server.repository';
import { GrantError } from './grant-error';
import { GrantsService, type Accepted } from './grants.service';
import { SigningService } from './signing.service';

type Fields = Record<string, unknown>;
type Row = Fields & { id: RecordId | string };

/** Where the address holds what a target names, and how the body calls it. */
const IN_ADDRESS = {
	channel: 'channelId',
	message: 'messageId',
	member: 'userId',
	category: 'categoryId',
	role: 'roleId'
} as const;
/** What the HTTP API calls differently from the bot API. */
const OTHER_NAMES: Record<string, string> = {
	channelIds: 'ids',
	categoryId: 'category_id',
	recipient_id: 'user_id'
};

/**
 * What a bot does for someone, or signs as itself: works out from the request what
 * it really does, has that checked against the signature, and lets the request go on
 * as the person. So everything that limits the person limits the bot too.
 */
@Injectable()
export class ActingService implements OnModuleInit, NestInterceptor {
	private readonly logger = new Logger(ActingService.name);

	constructor(
		private readonly gate: ActingGate,
		private readonly reflector: Reflector,
		private readonly grants: GrantsService,
		private readonly signing: SigningService,
		private readonly access: MemberAccessService,
		private readonly channels: ChannelRepository,
		private readonly messages: MessageRepository,
		private readonly members: ServerMemberRepository,
		private readonly roles: ServerRoleRepository,
		private readonly bots: BotRepository
	) {}

	onModuleInit(): void {
		this.gate.answerWith((context, bot, header) => this.admit(context, bot, header));
	}

	// ── Before ──────────────────────────────────────────────────────────

	private async admit(
		context: ExecutionContext,
		bot_did: string,
		header: string
	): Promise<AuthedUser> {
		const call = SignedCallSchema.safeParse(callFromHeader(header));
		if (!call.success) throw new GrantError('action_invalid', 'bad_format');
		const name = this.reflector.get<CallName | undefined>(SIGNABLE_KEY, context.getHandler());
		if (!name) throw new GrantError('ability_missing', 'not_offered');

		const request = context.switchToHttp().getRequest<AuthedRequest>();
		const accepted = await this.grants.accept(
			call.data,
			{ bot_did },
			await this.doing(context, name, request, call.data, bot_did)
		);
		this.signing.keep(request, accepted);
		const { did } = accepted;
		return { id: did, did, ...(did === bot_did && { bot: true }) };
	}

	/** From the request alone. The signature only says which of two abilities is meant. */
	private async doing(
		context: ExecutionContext,
		name: CallName,
		request: AuthedRequest,
		{ action: signed }: SignedCall,
		bot_did: string
	) {
		const server = await this.access.resolveRouteServerId(request);
		const fields = fieldsOf(name, request);
		const ids = Object.fromEntries(
			CALLS[name].target.map((part) => [part, String(fields[TARGET_FIELDS[part]])])
		);
		const fits = actionsFor(name, !!server);
		if (!fits.length) throw new GrantError('ability_missing', 'only_in_servers');
		const action = fits.find((one) => one === signed.action) ?? fits[0];

		if (ids.channel && !server) {
			const channel = await this.channels.findById(ids.channel);
			if (!channel || channel.encrypted) throw new GrantError('ability_missing', 'encrypted');
		}
		let edits: string | null = null;
		if (name === 'EditMessage' || name === 'DeleteMessage') {
			const message = await this.messages.findById(ids.message);
			if (!message || stringToRecordId.encode(message.channel_id) !== ids.channel) {
				throw new NotFoundException('Message not found');
			}
			const isTheirs = message.sender_id === signed.did;
			// Not what they wrote themselves, and not what another bot sent for them.
			const isFromHere = isTheirs && (signed.did === bot_did || message.via_bot === bot_did);
			if (action === 'messages.moderate' ? isTheirs : !isFromHere) {
				throw new GrantError('ability_missing', 'not_sent_by_this_bot');
			}
			edits = message.action_id ?? null;
		}
		if (signed.did !== bot_did) await this.assertNothingStays(name, fields, server);

		const required = this.reflector.get<PermissionName | undefined>(
			REQUIRE_PERMISSION_KEY,
			context.getHandler()
		);
		return {
			action,
			target: { ...(server && { server }), ...ids },
			body: callBody(name, fields, edits),
			...(server && required && { permission: required })
		};
	}

	/** Nothing a bot sets up for someone may still help it once the grant has ended. */
	private async assertNothingStays(
		name: CallName,
		fields: Fields,
		server: string | null
	): Promise<void> {
		if (name === 'CreateChannel' && !['text', 'voice', undefined].includes(fields.type as string)) {
			throw new GrantError('ability_missing', 'not_offered');
		}
		if (name !== 'UpdateRole' || !server) return;
		if (!('permissions_allow' in fields) && !('permissions_deny' in fields)) return;
		const id = fields.role_id as string;
		const role = await this.roles.findById(id);
		const members = await this.members.findMany({ server_id: stringToRecordId.decode(server) });
		const holders = members
			.filter((m) => m.role_ids?.some((held) => stringToRecordId.encode(held) === id))
			.map((m) => m.user_id);
		// The default role is the one that every bot there has.
		if (role?.is_default || (await this.bots.findMany()).some((b) => holders.includes(b.did))) {
			throw new GrantError('ability_missing', 'role_of_a_bot');
		}
	}

	// ── During and after ────────────────────────────────────────────────

	intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
		const request = context.switchToHttp().getRequest<AuthedRequest>();
		const accepted = context.getType() === 'http' && this.signing.keptOf(request);
		if (!accepted) return next.handle();
		const name = this.reflector.get<CallName>(SIGNABLE_KEY, context.getHandler());
		const { action, action_id, did, bot_did } = accepted;
		const now = { action_id, key: action.key, ...(bot_did !== did && { via_bot: bot_did }) };
		return acting.run(now, () =>
			next.handle().pipe(
				mergeMap(async (reply) => {
					const seen = now.via_bot ? await this.trimmed(name, reply, accepted) : reply;
					const made = name === 'SendMessage' ? idOf(reply as Row) : action.target.message;
					// Unless it was stored with the change. It is done by now, so failing here would make the bot do it again.
					await this.grants
						.recordOnce(accepted, made)
						.catch((err) => this.logger.error(`Action not recorded: ${describeError(err)}`));
					return seen;
				})
			)
		);
	}

	/** Takes out what the bot has no business with, though the person may see it. */
	private async trimmed(
		name: CallName,
		reply: unknown,
		{ bot_did, servers }: Accepted
	): Promise<unknown> {
		const isOpen = (row: Fields) => !row.encrypted;
		switch (name) {
			case 'ListServers': {
				const shared = await this.members.findMany({ user_id: bot_did });
				const ids = new Set(shared.map((m) => stringToRecordId.encode(m.server_id)));
				return (reply as Row[]).filter((row) => {
					const id = idOf(row);
					return ids.has(id) && (!servers || servers.includes(id));
				});
			}
			case 'ListDirectMessages':
			case 'ListMessages':
			case 'ListPins':
				return (reply as Row[]).filter(isOpen);
			case 'GetMessage':
				if (!isOpen(reply as Row)) throw new NotFoundException('Message not found');
				return reply;
			default:
				return reply;
		}
	}
}

const idOf = ({ id }: Row) => (typeof id === 'string' ? id : stringToRecordId.encode(id));

/** Everything the request says, under the names of the bot API. Refuses what isn't signed. */
function fieldsOf(name: CallName, { params, query, body }: AuthedRequest): Fields {
	const { target, fields } = CALLS[name];
	const known = new Set<string>([
		...fields,
		...target.map((part) => TARGET_FIELDS[part]),
		...(name === 'AddReaction' ? ['kind'] : [])
	]);
	const found: Fields = {};
	const add = (field: string, value: unknown) => {
		if (!known.has(field) || field in found) {
			throw new GrantError('action_invalid', 'unsigned_field');
		}
		found[field] = value;
	};
	for (const part of target) {
		const value = part !== 'server' && params[IN_ADDRESS[part]];
		if (typeof value === 'string') add(TARGET_FIELDS[part], value);
	}
	for (const [key, value] of [
		...Object.entries(query),
		...Object.entries((body ?? {}) as Fields)
	]) {
		// `type` of a reaction is only what its `kind` is signed as.
		if (name === 'AddReaction' && key === 'type') add('unknown', value);
		add(OTHER_NAMES[key] ?? key, value);
	}
	return found;
}
