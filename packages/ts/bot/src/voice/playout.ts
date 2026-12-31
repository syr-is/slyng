/**
 * Lets encoded pictures and sound out at the right moment, both by one clock.
 * The clock stands still while something is missing, so they stay together.
 */

import { isKeyframe, type Kind } from './frame-crypto';
import type { Encoded } from './containers';

/** So much has to be there before starting, so that it doesn't stop at once. */
const HEAD_START_MS = { recorded: 300, live: 1000 };
/** So much is read ahead. Live streams come in bursts of several seconds. */
const READ_AHEAD_MS = { recorded: 3500, live: 30_000 };
/** If one track is this far ahead, the other has a gap: go on without it. */
const GAP_MS = 2500;
/** Older sound than this is of no use anymore. */
const LATE_MS = 500;
/** Being further behind a live stream than before is fine up to here. */
const BEHIND_MS = 3000;
const TICK_MS = 50;

class Track {
	private items: Encoded[] = [];
	private at = 0;
	/** Everything up to here has arrived. */
	end: number;
	done = false;

	constructor(
		start: number,
		private readonly length: number
	) {
		this.end = start;
	}
	get first(): Encoded | undefined {
		return this.items[this.at];
	}
	push(item: Encoded): void {
		this.items.push(item);
		this.end = item.time + this.length;
	}
	shift(): Encoded {
		const item = this.items[this.at++];
		if (this.at > 256) {
			this.items = this.items.slice(this.at);
			this.at = 0;
		}
		return item;
	}
	lastKeyframe(from: number, to: number): number | undefined {
		for (let i = this.items.length - 1; i >= this.at; i--) {
			const { time, data } = this.items[i];
			if (time < from) return undefined;
			if (time <= to && isKeyframe(data)) return time;
		}
		return undefined;
	}
}

export interface PlayoutOptions {
	/** Where in the source this starts, in milliseconds. */
	start: number;
	live: boolean;
	/** How long one frame of each track is. */
	tracks: Partial<Record<Kind, number>>;
	/** `at` is by the clock on the wall, and only goes up. */
	send(kind: Kind, data: Buffer, at: number): void;
	now?(): number;
}

export type Tick = 'ended' | 'waiting' | number;

export class Playout {
	private readonly tracks = new Map<Kind, Track>();
	private readonly holds = new Set<string>();
	private readonly now: () => number;
	private readonly mode: 'live' | 'recorded';
	/** Position `base` was at `startedAt`. Not running without the latter. */
	private base: number;
	private startedAt?: number;
	private lastTick = 0;
	private stalledAt?: number;
	/** How much later than at first we play a live stream. */
	private behind = 0;

	constructor(private readonly options: PlayoutOptions) {
		this.now = options.now ?? (() => performance.now());
		this.mode = options.live ? 'live' : 'recorded';
		this.base = options.start;
		for (const [kind, length] of Object.entries(options.tracks)) {
			this.tracks.set(kind as Kind, new Track(options.start, length));
		}
	}

	get running(): boolean {
		return this.startedAt !== undefined;
	}

	/** Waiting for the source, and not because someone wanted it to. */
	get starved(): boolean {
		return !this.running && !this.holds.size;
	}

	get position(): number {
		if (this.startedAt === undefined) return this.base;
		return this.base + this.now() - this.startedAt;
	}

	/** Stand still for as long as there is any reason to. */
	hold(reason: string): void {
		this.stop(this.position);
		this.holds.add(reason);
	}

	release(reason: string): void {
		this.holds.delete(reason);
	}

	push(kind: Kind, item: Encoded): void {
		this.tracks.get(kind)!.push(item);
	}

	/** Nothing more will come. */
	finish(kind: Kind): void {
		this.tracks.get(kind)!.done = true;
	}

	hasRoom(kind: Kind): boolean {
		return this.tracks.get(kind)!.end - this.position < READ_AHEAD_MS[this.mode];
	}

	/** Sends what is due. Returns when to come back. */
	tick(): Tick {
		const tracks = [...this.tracks.values()];
		if (tracks.every((t) => t.done && !t.first)) return 'ended';
		if (this.startedAt === undefined && !this.start()) return 'waiting';

		const now = this.now();
		// This computer was asleep or busy: go on from where we were.
		const lost = now - this.lastTick - TICK_MS;
		if (lost > LATE_MS) this.startedAt! += lost;
		this.lastTick = now;
		if (this.behind > BEHIND_MS) this.catchUp();

		const position = this.position;
		for (const [kind, track] of this.tracks) {
			while (track.first && track.first.time <= position) {
				const { data, time } = track.shift();
				if (kind === 'audio' && position - time > LATE_MS) continue;
				this.options.send(kind, data, this.startedAt! + time - this.base);
			}
		}

		const missing = tracks.filter((t) => this.needs(t) && !t.first && t.end <= position);
		if (missing.length) {
			this.stop(Math.min(...missing.map((t) => t.end)));
			this.stalledAt = now;
			return 'waiting';
		}
		const next = Math.min(...tracks.map((t) => t.first?.time ?? Infinity));
		return Math.min(TICK_MS, Math.max(1, next - position));
	}

	private needs(track: Track): boolean {
		if (track.done) return false;
		return ![...this.tracks.values()].some((other) => other.end - track.end > GAP_MS);
	}

	private start(): boolean {
		const enough = (t: Track) => t.end - this.base >= HEAD_START_MS[this.mode];
		const tracks = [...this.tracks.values()];
		if (this.holds.size || !tracks.every((t) => enough(t) || !this.needs(t))) return false;
		if (!tracks.some((t) => t.first)) return false;
		const now = this.now();
		if (this.stalledAt !== undefined && this.options.live) this.behind += now - this.stalledAt;
		this.stalledAt = undefined;
		this.startedAt = this.lastTick = now;
		return true;
	}

	private stop(at: number): void {
		this.base = at;
		this.startedAt = undefined;
	}

	/** Skip what piled up while a live stream stood still, to a keyframe. */
	private catchUp(): void {
		const position = this.position;
		const spare =
			Math.min(...[...this.tracks.values()].map((t) => t.end)) - position - 2 * HEAD_START_MS.live;
		const target = position + Math.min(this.behind, spare);
		const video = this.tracks.get('video');
		const to = video ? video.lastKeyframe(position, target) : target;
		if (to === undefined || to - position < 1000) return;
		for (const track of this.tracks.values()) {
			while (track.first && track.first.time < to) track.shift();
		}
		this.behind -= to - position;
		this.stop(to);
		this.startedAt = this.lastTick;
	}
}
