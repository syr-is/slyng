import { randomBytes } from 'node:crypto';
import { INTERACTION_LIFE_MS, PRIVATE_MESSAGE, type Message } from '@slyng/types';

interface Private {
	message: Message;
	user: string;
	bytes: number;
	timer: NodeJS.Timeout;
}

/** One bot can't fill the server's memory: past this its oldest ones go. */
const MAX_BYTES_PER_BOT = 8 * 1024 * 1024;

/** Replies only one person sees. They are kept just long enough for their buttons to work. */
export class PrivateMessages {
	private readonly kept = new Map<string, Private>();
	private readonly bytes = new Map<string, number>();

	add(message: Omit<Message, 'id'>, user: string): Message {
		const id = `${PRIVATE_MESSAGE}${randomBytes(16).toString('hex')}`;
		const timer = setTimeout(() => this.remove(id), INTERACTION_LIFE_MS);
		timer.unref();
		this.kept.set(id, { message: { ...message, id }, user, bytes: 0, timer });
		return this.change(id, {}) as Message;
	}

	/** For the bot that sent it or the person it is for. */
	get(id: string, who: { bot?: string; user?: string }): Message | null {
		const found = this.kept.get(id);
		if (!found) return null;
		const theirs = who.bot === found.message.sender_id || who.user === found.user;
		return theirs ? found.message : null;
	}

	change(id: string, parts: Partial<Message>): Message | null {
		const found = this.kept.get(id);
		if (!found) return null;
		found.message = { ...found.message, ...parts };
		const bot = found.message.sender_id;
		const bytes = Buffer.byteLength(JSON.stringify(found.message));
		this.bytes.set(bot, (this.bytes.get(bot) ?? 0) + bytes - found.bytes);
		found.bytes = bytes;
		for (const [other, { message }] of this.kept) {
			if ((this.bytes.get(bot) ?? 0) <= MAX_BYTES_PER_BOT) break;
			if (other !== id && message.sender_id === bot) this.remove(other);
		}
		return found.message;
	}

	remove(id: string): boolean {
		const found = this.kept.get(id);
		if (!found) return false;
		clearTimeout(found.timer);
		this.kept.delete(id);
		const bot = found.message.sender_id;
		const left = (this.bytes.get(bot) ?? 0) - found.bytes;
		if (left > 0) this.bytes.set(bot, left);
		else this.bytes.delete(bot);
		return true;
	}
}
