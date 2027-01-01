import {
	ForbiddenException,
	Injectable,
	type OnModuleDestroy,
	type OnModuleInit
} from '@nestjs/common';
import { covers } from '@slyng/key-trees';
import { WsOp, type ConversationBot } from '@slyng/types';
import type { Subscription } from 'rxjs';
import { MemberAccessService } from '../auth/member-access.service';
import { ChannelRepository } from '../channel/channel.repository';
import { ChatGateway } from '../gateway/chat.gateway';
import { KeyGrantRepository, type KeyGrantRow } from '../grants/grants.repository';
import { GrantsService } from '../grants/grants.service';
import { InstanceConfigService } from '../idp/instance-config.service';

const readsMessages = ({ did, bot_did, statement }: KeyGrantRow) =>
	!!bot_did && bot_did !== did && statement.abilities.some((a) => covers(a, 'dms.read'));

/** Tells everyone in a direct message when somebody in it lets a bot read along. */
@Injectable()
export class ReadersService implements OnModuleInit, OnModuleDestroy {
	private ended?: Subscription;

	constructor(
		private readonly grants: GrantsService,
		private readonly rows: KeyGrantRepository,
		private readonly access: MemberAccessService,
		private readonly channels: ChannelRepository,
		private readonly instance: InstanceConfigService,
		private readonly gateway: ChatGateway
	) {}

	onModuleInit(): void {
		this.ended = this.grants.ended.subscribe((row) => {
			if (readsMessages(row)) void this.changed(row.did).catch(() => undefined);
		});
	}
	onModuleDestroy(): void {
		this.ended?.unsubscribe();
	}

	async list(did: string, channelId: string): Promise<ConversationBot[]> {
		if (!(await this.access.isParticipant(did, channelId))) {
			throw new ForbiddenException('You are not part of this conversation');
		}
		const channel = await this.channels.findById(channelId);
		// What is encrypted no bot can read, whatever anyone allowed.
		if (!channel || channel.encrypted || !(await this.instance.botsMayActForMembers())) return [];
		const people = await this.access.participantsOf(channelId);
		const grants = await Promise.all(
			people.map((person) => this.rows.findLive({ did: person, holder_kind: 'bot' }))
		);
		const found = grants.flat().filter(readsMessages);
		return [...new Map(found.map((g) => [`${g.did} ${g.bot_did}`, g])).values()].map((g) => ({
			did: g.did,
			bot_did: g.bot_did as string
		}));
	}

	/** Someone just allowed it, or it ended. */
	async changed(did: string): Promise<void> {
		for (const channel_id of await this.access.conversationsOf(did)) {
			for (const person of await this.access.participantsOf(channel_id)) {
				this.gateway.emitToUser(person, { op: WsOp.CONVERSATION_BOTS, d: { channel_id } });
			}
		}
	}
}
