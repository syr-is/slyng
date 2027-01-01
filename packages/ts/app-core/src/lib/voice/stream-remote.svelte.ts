/**
 * The buttons on the picture of a stream. They only ask: the streamer decides
 * what comes of it, and says where the stream is. See `specs/streams` in the docs.
 */

import type { StreamAction, StreamControls, StreamState } from '@slyng/call-keys';

/** Several steps in a row become one jump. */
const TOGETHER_MS = 250;
/** Without an answer for this long, they won't do it. */
const WAIT_MS = 5000;

export class StreamRemote {
	/** What they said last. */
	state = $state.raw<StreamState | null>(null);
	/** In milliseconds. Goes on by itself, and is where someone jumps to while that waits. */
	position = $state(0);
	/** What was pressed and has no answer yet. */
	waiting = $state<StreamAction | null>(null);

	private heardAt = 0;
	private waitingSince = 0;
	private goal: number | null = null;
	private jump?: ReturnType<typeof setTimeout>;

	constructor(
		private readonly controls: readonly StreamControls[],
		private readonly send: (action: StreamAction, position?: number) => void
	) {}

	has(control: StreamControls): boolean {
		return this.controls.includes(control);
	}
	/** Null if there is nowhere to jump to. */
	get length(): number | null {
		return this.has('seek') ? (this.state?.duration ?? null) : null;
	}

	hear(state: StreamState): void {
		// The server could send an old one again.
		if (this.state && state.seq <= this.state.seq) return;
		this.state = state;
		this.heardAt = Date.now();
		// A jump that hasn't even been asked for can't be what this is about.
		if (!this.jump) this.settle();
		this.tick();
	}

	/** To be called every now and then. */
	tick(): void {
		const { state } = this;
		if (!state) return;
		if (this.waiting && !this.jump && Date.now() - this.waitingSince > WAIT_MS) this.settle();
		const since = state.state === 'playing' ? Date.now() - this.heardAt : 0;
		this.position = this.goal ?? this.within(state.position + since);
	}

	toggle(): void {
		this.ask(this.state?.state === 'paused' ? 'resume' : 'pause');
	}

	/** To a position in milliseconds. */
	seek(position: number): void {
		if (this.length === null) return;
		this.goal = Math.round(this.within(position));
		this.wait('seek');
		clearTimeout(this.jump);
		this.jump = setTimeout(() => {
			this.jump = undefined;
			this.waitingSince = Date.now();
			this.send('seek', this.goal!);
		}, TOGETHER_MS);
		this.tick();
	}

	skip(by: number): void {
		this.seek(this.position + by);
	}

	/** Once, however often someone presses it. */
	ask(action: Exclude<StreamAction, 'seek'>): void {
		if (this.waiting === action) return;
		this.wait(action);
		this.send(action);
	}

	stop(): void {
		clearTimeout(this.jump);
		this.jump = undefined;
	}

	private within(position: number): number {
		return Math.min(Math.max(0, position), this.state?.duration ?? Infinity);
	}

	private wait(action: StreamAction): void {
		this.waiting = action;
		this.waitingSince = Date.now();
	}

	private settle(): void {
		this.waiting = null;
		this.goal = null;
	}
}
