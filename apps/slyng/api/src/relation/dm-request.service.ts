import {
	ForbiddenException,
	HttpException,
	Injectable,
	Logger,
	NotFoundException,
	Optional
} from '@nestjs/common';
import type { RecordId } from 'surrealdb';
import {
	BOT_REQUESTS_PER_HOUR,
	REQUESTS_PER_HOUR,
	WsOp,
	stringToRecordId,
	type DmRequestAnswer,
	type DmRequestContext,
	type DmState
} from '@slyng/types';
import {
	ChannelParticipantRepository,
	ChannelRepository,
	isAccepted,
	type ChannelParticipantRow,
	type ChannelRow
} from '../channel/channel.repository';
import { SANDBOX_ONLY } from '../bot-access/bot-access.service';
import { ChatGateway } from '../gateway/chat.gateway';
import { BotRepository } from '../integration/integration.repository';
import { ServerMemberRepository, ServerRepository } from '../server/server.repository';
import { DmPolicyService, dmRefusal } from './dm-policy.service';

const HOUR = 60 * 60 * 1000;

/**
 * Message requests. Whoever writes first has accepted the conversation; the
 * other side only has if they are friends or a bot, and otherwise does by
 * accepting or replying. The sender is never told that they were declined.
 */
@Injectable()
export class DmRequestService {
	private readonly logger = new Logger(DmRequestService.name);
	private readonly turns = new Map<string, Promise<unknown>>();

	constructor(
		private readonly channels: ChannelRepository,
		private readonly participants: ChannelParticipantRepository,
		private readonly policy: DmPolicyService,
		private readonly members: ServerMemberRepository,
		private readonly servers: ServerRepository,
		private readonly bots: BotRepository,
		@Optional() private readonly gateway?: ChatGateway
	) {}

	async isBot(did: string): Promise<boolean> {
		return !!(await this.bots.findOne({ did }));
	}

	/** The conversation between these two, made if there is none yet. */
	async open(from: string, to: string): Promise<ChannelRow> {
		await this.assertMayMeet(from, to);
		const existing = await this.reopen(from, to);
		if (existing) return existing;
		await this.assertBotMayWrite(from, to);
		const accepted = (await this.policy.areFriends(from, to)) || (await this.isBot(to));
		try {
			const channel = await this.channels.createDirect(from, to, accepted ? 'accepted' : 'request');
			this.announce(channel, from);
			if (accepted) this.announce(channel, to);
			return channel;
		} catch (err) {
			// The other person, or another click, was faster.
			const made = await this.reopen(from, to);
			if (made) return made;
			throw err;
		}
	}

	private async reopen(from: string, to: string): Promise<ChannelRow | null> {
		const [channel] = await this.channels.findDirect(from, to);
		if (!channel) return null;
		const { mine, other } = await this.sides(channel.id, from);
		if (other && !isAccepted(other)) await this.assertBotMayWrite(from, to);
		if (mine && !isAccepted(mine)) {
			// Nobody has written yet, so this person is just as much the first.
			if (!channel.last_message_at) await this.settle(mine, 'accepted');
			else if (mine.state === 'declined') await this.settle(mine, 'request');
			this.announce(channel, from);
		}
		return channel;
	}

	/** Refuses a message that may not be sent. */
	async admit(channel: ChannelRow, sender: string): Promise<void> {
		const { other } = await this.sides(channel.id, sender);
		if (!other) return;
		const check = await this.policy.canDM(sender, other.user_id);
		if (!check.allowed) throw new ForbiddenException(dmRefusal(check.reason));
		if (isAccepted(other)) return;
		const bot = await this.assertBotMayWrite(sender, other.user_id);
		if (!other.requested_at) {
			await this.inTurn(sender, () =>
				this.claim(sender, other.id, bot ? BOT_REQUESTS_PER_HOUR : REQUESTS_PER_HOUR)
			);
		}
	}

	/** An edit or a reaction reaches them too. */
	async admitEdit(channel: ChannelRow, sender: string): Promise<void> {
		const { other } = await this.sides(channel.id, sender);
		if (!other) return;
		await this.assertMayMeet(sender, other.user_id);
		if (await this.policy.isBlockedByEither(sender, other.user_id)) {
			throw new ForbiddenException(dmRefusal('blocked'));
		}
	}

	/** Call once a message is stored, with the channel as it was before. */
	async sent(channel: ChannelRow, sender: string): Promise<void> {
		const { mine, other } = await this.sides(channel.id, sender);
		if (mine && !isAccepted(mine)) await this.accept(mine, other?.user_id);
		if (other?.state === 'request' && !channel.last_message_at) {
			this.announce(channel, other.user_id);
			this.tell(other.user_id, channel.id, 'request');
		}
	}

	/** What answering a bot, or anything else that counts as a reply, does. */
	async replied(channelId: string, did: string): Promise<void> {
		const { mine, other } = await this.sides(stringToRecordId.decode(channelId), did);
		if (mine && !isAccepted(mine)) await this.accept(mine, other?.user_id);
	}

	async answer(
		channelId: string,
		did: string,
		action: DmRequestAnswer['action']
	): Promise<{ state: DmState }> {
		const { mine, other } = await this.received(channelId, did);
		if (action === 'accept') {
			await this.accept(mine, other?.user_id);
			return { state: 'accepted' };
		}
		await this.settle(mine, 'declined');
		return { state: 'declined' };
	}

	async context(channelId: string, did: string): Promise<DmRequestContext> {
		const { other } = await this.received(channelId, did);
		if (!other) return { servers: [], friends: [] };
		const [shared, friends] = await Promise.all([
			this.serversInCommon(did, other.user_id),
			this.policy.friendsInCommon(did, other.user_id)
		]);
		return { servers: (await this.servers.findByIds(shared)).map((s) => s.name), friends };
	}

	async serversInCommon(a: string, b: string): Promise<RecordId[]> {
		const [mine, theirs] = await Promise.all(
			[a, b].map((user_id) => this.members.findMany({ user_id }))
		);
		const ids = new Set(theirs.map((m) => stringToRecordId.encode(m.server_id)));
		return mine.map((m) => m.server_id).filter((id) => ids.has(stringToRecordId.encode(id)));
	}

	async befriended(a: string, b: string): Promise<void> {
		for (const { id } of await this.channels.findDirect(a, b)) {
			const { mine, other } = await this.sides(id, a);
			if (mine && !isAccepted(mine)) await this.accept(mine, b);
			if (other && !isAccepted(other)) await this.accept(other, a);
		}
	}

	async blocked(actor: string, target: string): Promise<void> {
		for (const { id } of await this.channels.findDirect(actor, target)) {
			const { mine } = await this.sides(id, actor);
			if (mine?.state === 'request') await this.settle(mine, 'declined');
			for (const did of [actor, target]) {
				// The block counts, whether or not the call server answers.
				void this.gateway
					?.hangUp(did, stringToRecordId.encode(id))
					.catch((err: Error) => this.logger.error(`Call not ended: ${err.message}`));
			}
		}
	}

	private async assertMayMeet(a: string, b: string): Promise<void> {
		if (!(await this.policy.mayMeet(a, b))) {
			throw new ForbiddenException(SANDBOX_ONLY);
		}
	}

	/** Bots can't go looking for people. Says whether the sender is one. */
	private async assertBotMayWrite(from: string, to: string): Promise<boolean> {
		if (!(await this.isBot(from))) return false;
		if (!(await this.serversInCommon(from, to)).length) {
			throw new ForbiddenException('Bots can only write first to people they share a server with');
		}
		return true;
	}

	private async claim(sender: string, side: RecordId, limit: number): Promise<void> {
		// Another message may have taken it while this one waited.
		if ((await this.participants.findById(side))?.requested_at) return;
		const now = new Date();
		const recent = await this.participants.countRequests(sender, new Date(+now - HOUR));
		if (recent >= limit) {
			throw new HttpException('You wrote to a lot of new people. Try again in an hour.', 429);
		}
		await this.participants.merge(side, { requested_by: sender, requested_at: now });
	}

	/** One at a time for each person, so that a burst can't get past the limit. */
	private inTurn(did: string, run: () => Promise<void>): Promise<void> {
		const turn = (this.turns.get(did) ?? Promise.resolve()).then(run);
		const settled = turn
			.catch(() => {})
			.then(() => {
				if (this.turns.get(did) === settled) this.turns.delete(did);
			});
		this.turns.set(did, settled);
		return turn;
	}

	private async received(channelId: string, did: string) {
		const channel = await this.channels.findById(channelId);
		if (channel?.type === 'direct') {
			const { mine, other } = await this.sides(channel.id, did);
			if (mine && !isAccepted(mine)) return { mine, other };
		}
		throw new NotFoundException('This is not a message request');
	}

	private async sides(channel_id: RecordId, did: string) {
		const rows = await this.participants.findMany({ channel_id });
		return {
			mine: rows.find((p) => p.user_id === did),
			other: rows.find((p) => p.user_id !== did)
		};
	}

	private async accept(side: ChannelParticipantRow, sender?: string): Promise<void> {
		await this.settle(side, 'accepted');
		// They can call and turn on encryption from now on.
		if (sender) this.tell(sender, side.channel_id, 'accepted');
	}

	private async settle(side: ChannelParticipantRow, state: DmState): Promise<void> {
		await this.participants.merge(side.id, { state, updated_at: new Date() });
		this.tell(side.user_id, side.channel_id, state);
	}

	private tell(did: string, channel: RecordId, state: DmState): void {
		this.gateway?.emitToUser(did, {
			op: WsOp.DM_REQUEST_UPDATE,
			d: { channel_id: stringToRecordId.encode(channel), state }
		});
	}

	private announce(channel: ChannelRow, did: string): void {
		this.gateway?.emitToUser(did, { op: WsOp.DM_CHANNEL_CREATE, d: channel });
	}
}
