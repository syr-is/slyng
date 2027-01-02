import type { FeedPost, NotificationLevel, PushMessage } from '@slyng/types';

export type Reason = 'mention' | 'direct' | 'group' | 'message';

/** A channel's own level beats its server's, which beats the default. */
export function effectiveLevel(
	levels: Map<string, NotificationLevel>,
	channelId: string,
	serverId: string | null,
	fallback: NotificationLevel
): NotificationLevel {
	return levels.get(channelId) ?? (serverId ? levels.get(serverId) : undefined) ?? fallback;
}

export interface Notice {
	reason: Reason;
	sender: string;
	channelId: string;
	channelName: string | null;
	serverId: string | null;
	serverName: string | null;
	content: string;
	hasFile: boolean;
	hasPoll: boolean;
}

/** What the notification says. The message itself only with `preview`. */
export function describe(notice: Notice, preview: boolean): PushMessage {
	const place = notice.reason === 'mention' ? `#${notice.channelName} in ${notice.serverName}` : '';
	const title = {
		mention: `${notice.sender} mentioned you`,
		direct: `${notice.sender} sent you a message`,
		group: `${notice.sender} in ${notice.channelName ?? 'a group'}`,
		message: `${notice.sender} in #${notice.channelName}`
	}[notice.reason];
	return {
		title,
		body: preview ? summary(notice) : place || 'New message',
		tag: notice.channelId,
		url: `/channels/${notice.serverId ? encodeURIComponent(notice.serverId) : '@me'}/${encodeURIComponent(notice.channelId)}`
	};
}

/** Someone was mentioned in a post. What it says only with `preview`. */
export function describePost(
	author: string,
	post: Pick<FeedPost, 'did' | 'local_id' | 'title' | 'description' | 'content'>,
	preview: boolean
): PushMessage {
	const text = (post.title || post.description || post.content || '')
		.slice(0, 2000)
		.replace(/!\[[^\]]*\]\([^)]*\)/g, '')
		.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/\s+/g, ' ')
		.trim();
	return {
		title: `${author} mentioned you in a post`,
		body:
			(preview && (text.length > 180 ? `${text.slice(0, 179)}…` : text)) || 'Open it to read more',
		tag: `post:${post.did}/${post.local_id}`,
		url: `/p/${encodeURIComponent(post.did)}/${encodeURIComponent(post.local_id)}`
	};
}

function summary({ content, hasFile, hasPoll }: Notice): string {
	const text = content
		.replace(/<@everyone>/g, '@everyone')
		.replace(/<@did:[^\s<>]+>/g, '@someone')
		.replace(/\s+/g, ' ')
		.trim();
	if (text) return text.length > 180 ? `${text.slice(0, 179)}…` : text;
	return hasPoll ? 'Started a poll' : hasFile ? 'Sent a file' : 'New message';
}
