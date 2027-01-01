import { createHash } from 'node:crypto';
import {
	BadRequestException,
	ForbiddenException,
	Injectable,
	NotFoundException,
	Optional
} from '@nestjs/common';
import { messageBody } from '@slyng/key-trees';
import { RecordId } from 'surrealdb';
import { Permissions, WsOp, stringToRecordId, type PollCreate } from '@slyng/types';
import { ChannelRepository } from '../channel/channel.repository';
import type { PaginationOptions } from '../common/pagination';
import { ChatGateway } from '../gateway/chat.gateway';
import type { Sign } from '../grants/signing.service';
import { RoleService } from '../role/role.service';
import { MessageRepository, PollVoteRepository, type PollRow } from './message.repository';
import { MessageService } from './message.service';
import { countVotes, voteProblem } from './poll-results';

@Injectable()
export class PollService {
	constructor(
		private readonly messageService: MessageService,
		private readonly messages: MessageRepository,
		private readonly votes: PollVoteRepository,
		private readonly channels: ChannelRepository,
		private readonly roles: RoleService,
		@Optional() private readonly gateway?: ChatGateway
	) {}

	async create(channelId: string, userId: string, input: PollCreate, sign?: Sign) {
		const channel = await this.channels.findById(channelId);
		if (!channel || channel.type === 'direct') {
			throw new BadRequestException('Polls need a channel or a group');
		}
		const poll: PollRow = {
			question: input.question,
			options: input.options.map((text, i) => ({ id: String(i + 1), text })),
			multiple: input.multiple,
			anonymous: input.anonymous,
			ends_at: new Date(Date.now() + input.hours * 60 * 60 * 1000)
		};
		// The question doubles as the message text, so search, pins, replies
		// and notifications treat a poll like anything else somebody said.
		return this.messageService.create(channelId, userId, input.question, [], [], {
			poll,
			// What was asked for. The time it ends is only worked out here.
			sign: sign && ((doing) => sign({ ...doing, body: messageBody({ poll: input }) }))
		});
	}

	async vote(channelId: string, messageId: string, userId: string, options: string[]) {
		const poll = await this.pollIn(messageId);
		const problem = voteProblem(poll, options);
		if (problem) throw new BadRequestException(problem);

		const message_id = stringToRecordId.decode(messageId);
		if (options.length) {
			const now = new Date();
			await this.votes.put(voteId(messageId, userId), {
				message_id,
				user_id: userId,
				options,
				created_at: now,
				updated_at: now
			});
		} else {
			await this.votes.takeBack(message_id, userId);
		}

		const results = countVotes(poll, await this.votes.findForMessages([message_id]));
		const update = { channel_id: channelId, message_id: messageId, poll_results: results };
		this.gateway?.emitToChannel(channelId, { op: WsOp.POLL_UPDATE, d: update });
		// Their other devices need to know what they picked; nobody else does.
		this.gateway?.emitToUser(userId, {
			op: WsOp.POLL_UPDATE,
			d: { ...update, poll_mine: options }
		});
		return { poll_results: results, poll_mine: options };
	}

	/** The author can end a poll early, and so can a moderator. */
	async end(channelId: string, messageId: string, userId: string) {
		const message = await this.messages.findById(messageId);
		const poll = await this.pollIn(messageId);
		if (message?.sender_id !== userId) {
			const channel = await this.channels.findById(channelId);
			const refusal = 'Only its author or a moderator can end a poll';
			if (!channel?.server_id) throw new ForbiddenException(refusal);
			await this.roles.requirePermission(
				userId,
				stringToRecordId.encode(channel.server_id),
				'MANAGE_MESSAGES',
				channelId,
				refusal
			);
		}
		const now = new Date();
		if (new Date(poll.ends_at) <= now) throw new BadRequestException('This poll has ended');
		await this.messages.merge(messageId, {
			poll: { ...poll, ends_at: now },
			updated_at: now
		});
		this.gateway?.emitToChannel(channelId, {
			op: WsOp.POLL_UPDATE,
			d: { channel_id: channelId, message_id: messageId, ends_at: now.toISOString() }
		});
	}

	async voters(messageId: string, option: string, page: PaginationOptions) {
		const poll = await this.pollIn(messageId);
		if (poll.anonymous) throw new ForbiddenException('Votes in this poll are anonymous');
		const { items, total } = await this.votes.findVoters(
			stringToRecordId.decode(messageId),
			option,
			Math.min(page.limit ?? 50, 100),
			page.offset ?? 0
		);
		return {
			items: items.map(({ user_id, created_at }) => ({ user_id, created_at })),
			total
		};
	}

	private async pollIn(messageId: string): Promise<PollRow> {
		const message = await this.messages.findById(messageId);
		if (!message?.poll || message.deleted) throw new NotFoundException('Poll not found');
		return message.poll;
	}
}

function voteId(messageId: string, userId: string): RecordId {
	const key = createHash('sha256')
		.update(JSON.stringify([messageId, userId]))
		.digest('hex');
	return new RecordId('poll_vote', key);
}
