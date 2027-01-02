import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { stringToRecordId, TEST_SERVERS_PER_PERSON, WsOp, type TestServerView } from '@slyng/types';
import { MemberAccessService } from '../auth/member-access.service';
import { BotNewsService } from '../bot-access/bot-news.service';
import { BotLeaversService } from '../bot-team/bot-leavers.service';
import { ChannelRepository } from '../channel/channel.repository';
import { ChatGateway } from '../gateway/chat.gateway';
import { BotService } from '../integration/bot.service';
import {
	BotCommandRepository,
	BotRepository,
	type BotRow
} from '../integration/integration.repository';
import { MessageRepository } from '../message/message.repository';
import { ServerRepository, memberView, type ServerRow } from '../server/server.repository';
import { ServerService } from '../server/server.service';

/** Small servers of their own for a sandbox, where only its makers and testers can join. */
@Injectable()
export class TestServerService {
	constructor(
		private readonly bots: BotRepository,
		private readonly servers: ServerRepository,
		private readonly channels: ChannelRepository,
		private readonly messages: MessageRepository,
		private readonly commands: BotCommandRepository,
		private readonly access: MemberAccessService,
		private readonly serverService: ServerService,
		private readonly botService: BotService,
		private readonly leavers: BotLeaversService,
		private readonly news: BotNewsService,
		private readonly gateway: ChatGateway
	) {}

	of(sandbox_did: string): Promise<ServerRow[]> {
		return this.servers.findMany({ sandbox_did }, { sort: { field: 'created_at', order: 'asc' } });
	}

	async list(actor: string, did: string): Promise<TestServerView[]> {
		return Promise.all((await this.of(did)).map((server) => this.view(actor, server)));
	}

	async create(actor: string, did: string): Promise<TestServerView> {
		const bot = await this.sandbox(did);
		const mine = (await this.servers.findMany({ owner_id: actor })).filter((s) => s.sandbox_did);
		if (mine.length >= TEST_SERVERS_PER_PERSON) {
			throw new ConflictException(
				`You can have up to ${TEST_SERVERS_PER_PERSON} test servers. Delete one first.`
			);
		}
		const { name } = await this.news.person(did);
		const made = await this.serverService.create(
			actor,
			`${name} (${bot.sandbox_name})`.slice(0, 100)
		);
		const id = stringToRecordId.encode(made.id);
		try {
			await this.servers.merge(id, { sandbox_did: did });
			await this.botService.addToServer(actor, did, id, BigInt(bot.install_permissions ?? 0));
		} catch (err) {
			await this.serverService.delete(id, actor);
			throw err;
		}
		const server = (await this.servers.findById(id)) as ServerRow;
		this.gateway.emitToUser(actor, { op: WsOp.SERVER_UPDATE, d: memberView(server) });
		await this.news.about(bot, { by: actor, action: 'bot_test_server_create' });
		return this.view(actor, server);
	}

	async reset(actor: string, did: string, serverId: string): Promise<void> {
		const bot = await this.sandbox(did);
		await this.clear(actor, await this.its(did, serverId));
		await this.leavers.commandsChanged(did);
		await this.news.about(bot, { by: actor, action: 'bot_test_server_reset' });
	}

	/** Its messages and what the bot has registered only there. */
	async clear(actor: string, server: ServerRow): Promise<void> {
		const channels = await this.channels.findMany({ server_id: server.id });
		const gone = await this.messages.clearChannels(
			channels.map((channel) => channel.id),
			actor
		);
		for (const { id, channel_id } of gone) {
			const channel = stringToRecordId.encode(channel_id);
			this.gateway.emitToChannel(channel, {
				op: WsOp.MESSAGE_DELETE,
				d: { id: stringToRecordId.encode(id), channel_id: channel }
			});
		}
		await this.commands.deleteWhere({ bot_did: server.sandbox_did, server_id: server.id });
	}

	async delete(actor: string, did: string, serverId: string): Promise<void> {
		const bot = await this.sandbox(did);
		const server = await this.its(did, serverId);
		await this.serverService.delete(serverId, server.owner_id);
		await this.news.about(bot, { by: actor, action: 'bot_test_server_delete' });
	}

	private async its(did: string, serverId: string): Promise<ServerRow> {
		const server = serverId.startsWith('server:') ? await this.servers.findById(serverId) : null;
		if (!server || server.sandbox_did !== did) throw new NotFoundException('Test server not found');
		return server;
	}

	private async sandbox(did: string): Promise<BotRow> {
		const bot = await this.bots.findOne({ did });
		if (!bot?.production_did) throw new NotFoundException('Only a sandbox has test servers');
		return bot;
	}

	private async view(actor: string, server: ServerRow): Promise<TestServerView> {
		const id = stringToRecordId.encode(server.id);
		return {
			id,
			name: server.name,
			owner: await this.news.person(server.owner_id),
			member: await this.access.isMember(actor, id),
			created_at: new Date(server.created_at).toISOString()
		};
	}
}
