import { BadRequestException, Injectable } from '@nestjs/common';
import {
	hasPermission,
	Permissions,
	stringToRecordId,
	WsOp,
	type AvailableCommand,
	type Command,
	type CommandInput
} from '@slyng/types';
import { MemberAccessService } from '../auth/member-access.service';
import { BotAccessService } from '../bot-access/bot-access.service';
import { BotNewsService } from '../bot-access/bot-news.service';
import { ChannelRepository } from '../channel/channel.repository';
import { ChatGateway } from '../gateway/chat.gateway';
import { BotRepository, type BotCommandRow } from '../integration/integration.repository';
import { RoleService } from '../role/role.service';
import { ServerMemberRepository } from '../server/server.repository';
import { CommandStore } from './command.repository';

function view(row: BotCommandRow): Command {
	return {
		id: stringToRecordId.encode(row.id),
		...(row.server_id ? { server_id: stringToRecordId.encode(row.server_id) } : {}),
		name: row.name,
		description: row.description,
		options: row.options,
		...(row.required_permissions ? { required_permissions: row.required_permissions } : {}),
		...(row.bot_permissions ? { bot_permissions: row.bot_permissions } : {}),
		direct_messages: row.direct_messages
	};
}

@Injectable()
export class CommandService {
	constructor(
		private readonly commands: CommandStore,
		private readonly bots: BotRepository,
		private readonly channels: ChannelRepository,
		private readonly members: ServerMemberRepository,
		private readonly access: MemberAccessService,
		private readonly roles: RoleService,
		private readonly gateway: ChatGateway,
		private readonly botAccess: BotAccessService,
		private readonly news: BotNewsService
	) {}

	async list(bot: string, serverId?: string): Promise<Command[]> {
		return (await this.commands.of(bot, ref(serverId))).map(view);
	}

	check(wanted: CommandInput[]): void {
		for (const { name, options } of wanted) {
			const problem = shapeProblem(options);
			if (problem) throw new BadRequestException(`${name}: ${problem}`);
		}
	}

	async replace(bot: string, serverId: string | undefined, wanted: CommandInput[]) {
		this.check(wanted);
		const before = await this.list(bot, serverId);
		await this.commands.replace(bot, ref(serverId), wanted);
		const after = await this.list(bot, serverId);
		// Most bots register the same ones every time they start.
		if (JSON.stringify(before) !== JSON.stringify(after)) await this.announce(bot, serverId);
		return after;
	}

	private async announce(bot: string, serverId?: string): Promise<void> {
		const row = await this.bots.findOne({ did: bot });
		if (row) this.news.refresh(await this.botAccess.audience(row));
		const servers = serverId
			? [serverId]
			: (await this.members.findMany({ user_id: bot })).map((m) =>
					stringToRecordId.encode(m.server_id)
				);
		for (const server_id of servers) {
			this.gateway.emitToServer(server_id, { op: WsOp.COMMANDS_UPDATE, d: { server_id } });
		}
		if (serverId) return;
		for (const channel_id of await this.access.conversationsOf(bot)) {
			this.gateway.emitToChannel(channel_id, { op: WsOp.COMMANDS_UPDATE, d: { channel_id } });
		}
	}

	/** What this person can use in this channel. */
	async available(channelId: string, user: string): Promise<AvailableCommand[]> {
		if (!(await this.access.canReadChannels(user, [channelId])).has(channelId)) return [];
		const channel = await this.channels.findById(channelId);
		if (!channel) return [];
		if (!channel.server_id) {
			if (channel.type !== 'direct') return [];
			const other = (await this.access.participantsOf(channelId)).find((did) => did !== user);
			const rows =
				other && (await this.botAccess.canUse(user, other))
					? await this.commands.of(other, null)
					: [];
			return rows.filter((r) => r.direct_messages).map((r) => ({ ...view(r), bot_did: r.bot_did }));
		}

		const serverId = stringToRecordId.encode(channel.server_id);
		const permissions = await this.roles.computePermissions(user, serverId, channelId);
		if (!hasPermission(permissions, Permissions.SEND_MESSAGES)) return [];
		const rows = (await this.commands.onServer(channel.server_id)).filter(
			(r) => !r.required_permissions || hasPermission(permissions, BigInt(r.required_permissions))
		);
		const here = new Set<string>();
		for (const bot of new Set(rows.map((r) => r.bot_did))) {
			if (!(await this.access.canReadChannels(bot, [channelId])).has(channelId)) continue;
			if (await this.botAccess.canUse(user, bot)) here.add(bot);
		}
		// One made for this server stands in for the same bot's general one.
		const own = new Set(rows.filter((r) => r.server_id).map((r) => `${r.bot_did} ${r.name}`));
		return rows
			.filter((r) => here.has(r.bot_did))
			.filter((r) => r.server_id || !own.has(`${r.bot_did} ${r.name}`))
			.map((r) => ({ ...view(r), bot_did: r.bot_did }));
	}
}

const ref = (serverId?: string) => (serverId ? stringToRecordId.decode(serverId) : null);

/** What the schema can't say about a command's options. */
function shapeProblem(options: CommandInput['options']): string | null {
	const subs = options.filter((o) => o.type === 'subcommand');
	if (subs.length && subs.length !== options.length) {
		return 'Subcommands and other options cannot be mixed';
	}
	const levels = [options, ...options.flatMap((o) => (o.type === 'subcommand' ? [o.options] : []))];
	for (const level of levels) {
		if (new Set(level.map((o) => o.name)).size !== level.length) {
			return 'Two options have the same name';
		}
	}
	return null;
}
