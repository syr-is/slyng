/**
 * Tells the viewers what there is to choose from and where it is, sends each the
 * subtitles they asked for, and hears what they press. See `specs/streams` in
 * the docs.
 */

import { randomBytes } from 'node:crypto';
import {
	controlFor,
	readStreamControl,
	readStreamWant,
	STREAM_TOPICS,
	STREAM_TRACK,
	type StreamAction,
	type StreamManifest,
	type StreamState
} from '@slyng/call-keys';
import type { Call } from './call';

type Offer = Pick<StreamManifest, 'video' | 'audio' | 'subtitles' | 'live' | 'rewind' | 'controls'>;

/** What the buttons on the picture are about. */
export interface Controlled {
	/** Null while nothing is on. */
	state(): Pick<StreamState, 'state' | 'position' | 'duration'> | null;
	pressed(did: string, action: StreamAction, position?: number): void;
}

/** How often viewers hear where it is, even if nothing changes. */
const STATE_MS = 10_000;
/** What one viewer may press in this time. The rest is ignored. */
const PRESSES = { most: 10, ms: 5000 };

export class StreamSender {
	readonly id = randomBytes(12).toString('hex');
	private offer?: Offer;
	/** Which subtitles each viewer wants. */
	private readonly wants = new Map<string, string>();
	/** What is on now, of those that anyone wants. */
	private readonly shown = new Map<string, string>();
	private seq = 0;
	private stateTimer?: NodeJS.Timeout;
	/** How often each viewer pressed something lately. */
	private readonly presses = new Map<string, { since: number; count: number }>();

	constructor(
		private readonly call: Call,
		private readonly controlled: Controlled
	) {
		call.viewers.on('message', this.receive).on('left', this.left);
	}

	/** The server sees it, so it says nothing about what is in the track. */
	trackName(track: string): string {
		return `${STREAM_TRACK}${this.id.slice(0, 8)}-${track}`;
	}

	start(offer: Offer): void {
		this.offer = offer;
		this.sendManifest(null);
		if (!offer.controls?.length) return;
		this.sendState();
		this.stateTimer = setInterval(() => this.sendState(), STATE_MS);
		this.stateTimer.unref();
	}

	end(): void {
		this.call.viewers.off('message', this.receive).off('left', this.left);
		clearInterval(this.stateTimer);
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

	/** Only needed by those who have buttons for it. */
	sendState(to: string | null = null): void {
		const now = this.offer?.controls?.length && this.controlled.state();
		if (!now) return;
		const head = { type: 'slyng.stream-state/0.1', stream: this.id, seq: ++this.seq };
		const position = Math.round(now.position);
		this.call.tell(to, STREAM_TOPICS.state, { ...head, ...now, position });
	}

	private sendText(did: string, subtitles: string): void {
		const text = this.shown.get(subtitles) ?? '';
		const head = { type: 'slyng.stream-text/0.1', stream: this.id, seq: ++this.seq };
		this.call.tell(did, STREAM_TOPICS.text, { ...head, subtitles, text });
	}

	private readonly receive = (from: string, topic: string, message: unknown): void => {
		if (topic === STREAM_TOPICS.ask) {
			this.sendManifest(from);
			return this.sendState(from);
		}
		if (topic === STREAM_TOPICS.control) return this.press(from, message);
		const want = topic === STREAM_TOPICS.want && readStreamWant(message);
		if (!want || want.stream !== this.id) return;
		const { subtitles } = want;
		if (subtitles === null) this.forget(from);
		else if (this.offer?.subtitles.some(({ id }) => id === subtitles)) {
			this.wants.set(from, subtitles);
			this.sendText(from, subtitles);
		}
	};

	private press(from: string, message: unknown): void {
		const control = readStreamControl(message);
		if (!control || control.stream !== this.id) return;
		const { action, position } = control;
		if (!this.offer?.controls?.includes(controlFor(action))) return;
		const now = performance.now();
		let lately = this.presses.get(from);
		if (!lately || now - lately.since > PRESSES.ms) {
			this.presses.set(from, (lately = { since: now, count: 0 }));
		}
		if (++lately.count > PRESSES.most) return;
		const end = this.controlled.state()?.duration ?? Infinity;
		this.controlled.pressed(from, action, position && Math.min(position, end));
	}

	private readonly left = (did: string): void => {
		this.presses.delete(did);
		this.forget(did);
	};

	private readonly forget = (did: string): void => {
		this.wants.delete(did);
		const wanted = new Set(this.wants.values());
		// What was on last says nothing about when someone wants it again.
		for (const id of this.shown.keys()) if (!wanted.has(id)) this.shown.delete(id);
	};
}
