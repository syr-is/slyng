/**
 * Tells the viewers what there is to choose from, and sends each the subtitles
 * they asked for. See `specs/streams` in the docs.
 */

import { randomBytes } from 'node:crypto';
import { readStreamWant, STREAM_TOPICS, STREAM_TRACK, type StreamManifest } from '@slyng/call-keys';
import type { Call } from './call';

type Offer = Pick<StreamManifest, 'video' | 'audio' | 'subtitles' | 'live' | 'rewind'>;

export class StreamSender {
	readonly id = randomBytes(12).toString('hex');
	private offer?: Offer;
	/** Which subtitles each viewer wants. */
	private readonly wants = new Map<string, string>();
	/** What is on now, of those that anyone wants. */
	private readonly shown = new Map<string, string>();
	private seq = 0;

	constructor(private readonly call: Call) {
		call.viewers.on('message', this.receive).on('left', this.forget);
	}

	/** The server sees it, so it says nothing about what is in the track. */
	trackName(track: string): string {
		return `${STREAM_TRACK}${this.id.slice(0, 8)}-${track}`;
	}

	start(offer: Offer): void {
		this.offer = offer;
		this.sendManifest(null);
	}

	end(): void {
		this.call.viewers.off('message', this.receive).off('left', this.forget);
		if (!this.offer) return;
		const end = { type: 'slyng.stream-end/0.1', stream: this.id };
		this.call.tell(null, STREAM_TOPICS.manifest, end);
	}

	/** Sends each viewer their subtitles if they changed. */
	showText(textOf: (subtitles: string) => string): void {
		for (const subtitles of new Set(this.wants.values())) {
			const text = textOf(subtitles);
			if (text === (this.shown.get(subtitles) ?? '')) continue;
			this.shown.set(subtitles, text);
			for (const [did, wanted] of this.wants) {
				if (wanted === subtitles) this.sendText(did, subtitles);
			}
		}
	}

	private sendManifest(to: string | null): void {
		if (!this.offer) return;
		const head = { type: 'slyng.stream-manifest/0.1', stream: this.id, seq: 1 };
		this.call.tell(to, STREAM_TOPICS.manifest, { ...head, ...this.offer });
	}

	private sendText(did: string, subtitles: string): void {
		const text = this.shown.get(subtitles) ?? '';
		const head = { type: 'slyng.stream-text/0.1', stream: this.id, seq: ++this.seq };
		this.call.tell(did, STREAM_TOPICS.text, { ...head, subtitles, text });
	}

	private readonly receive = (from: string, topic: string, message: unknown): void => {
		if (topic === STREAM_TOPICS.ask) return this.sendManifest(from);
		const want = topic === STREAM_TOPICS.want && readStreamWant(message);
		if (!want || want.stream !== this.id) return;
		const { subtitles } = want;
		if (subtitles === null) this.forget(from);
		else if (this.offer?.subtitles.some(({ id }) => id === subtitles)) {
			this.wants.set(from, subtitles);
			this.sendText(from, subtitles);
		}
	};

	private readonly forget = (did: string): void => {
		this.wants.delete(did);
		const wanted = new Set(this.wants.values());
		// What was on last says nothing about when someone wants it again.
		for (const id of this.shown.keys()) if (!wanted.has(id)) this.shown.delete(id);
	};
}
