import type { PollCreate, PollResults, PollVoter } from '@slyng/types';
import { idpJson } from './idp-fetch.js';
import { addMessage, applyPoll, type MessageData } from './stores/messages.svelte';

const base = (channelId: string) => `/channels/${encodeURIComponent(channelId)}/polls`;

export async function createPoll(channelId: string, input: PollCreate): Promise<void> {
	const message = await idpJson<MessageData>(base(channelId), {
		method: 'POST',
		body: JSON.stringify(input)
	});
	addMessage({ ...message, poll_mine: [] });
}

export async function votePoll(
	channelId: string,
	messageId: string,
	options: string[]
): Promise<void> {
	const result = await idpJson<{
		poll_results: PollResults;
		poll_mine: string[];
	}>(`${base(channelId)}/${encodeURIComponent(messageId)}/vote`, {
		method: 'PUT',
		body: JSON.stringify({ options })
	});
	applyPoll({ channel_id: channelId, message_id: messageId, ...result });
}

export function endPoll(channelId: string, messageId: string) {
	return idpJson(`${base(channelId)}/${encodeURIComponent(messageId)}/end`, {
		method: 'POST'
	});
}

export function pollVoters(channelId: string, messageId: string, option: string, offset = 0) {
	const query = new URLSearchParams({
		option,
		offset: String(offset),
		limit: '50'
	});
	return idpJson<{ items: PollVoter[]; total: number }>(
		`${base(channelId)}/${encodeURIComponent(messageId)}/voters?${query}`
	);
}
