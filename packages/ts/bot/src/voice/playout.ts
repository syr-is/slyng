/**
 * Lets encoded pictures and sound out at the right moment, both by one clock.
 * The clock stands still while something is missing, so they stay together.
 */

import type { Encoded } from './containers';

/** So much has to be there before starting, so that it doesn't stop at once. */
const HEAD_START_MS = { recorded: 300, live: 1000 };
/** So much is read ahead. Live streams come in bursts of several seconds. */
const READ_AHEAD_MS = { recorded: 3500, live: 30_000 };
/**
 * And so much of bare pictures, which are big. What comes after is held back in
 * `gate.ts`, where it is still small.
 */
const BULKY_AHEAD_MS = { recorded: 700, live: 1200 };
/** If one track is this far ahead, the other has a gap: go on without it. */
const GAP_MS = 2500;
/** If there is so much of one track and nothing of the other, that one won't come. */
const ALONE_MS = 30_000;
/** Older sound than this is of no use anymore. */
const LATE_MS = 500;
/** Being further behind a live stream than before is fine up to here. */
const BEHIND_MS = 3000;
/** Skipping goes in steps of this, for as long as the source has more. */
const SKIP_MS = 500;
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
	drop(from: number, to: number): void {
		this.items = this.queued.filter(({ time }) => time < from || time >= to);
		this.at = 0;
	}
	get queued(): Encoded[] {
		return this.items.slice(this.at);
	}
}

export interface PlayoutOptions {
	/** Where in the source this starts, in milliseconds. */
	start: number;
	live: boolean;
	/** How long one frame of each track is. */
	tracks: Record<string, number>;
	/** The one that takes a lot of memory. */
	bulky?: string;
	/** `at` is by the clock on the wall, and only goes up. */
	send(track: string, item: Encoded, at: number): void;
	now?(): number;
}

export type Tick = 'ended' | 'waiting' | number;

export class Playout {
	private readonly tracks = new Map<string, Track>();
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
	/** What we leave out to catch up. Over once we have `jumped` it. */
	private skip?: { from: number; to: number; jumped: boolean };

	constructor(private readonly options: PlayoutOptions) {
		this.now = options.now ?? (() => performance.now());
		this.mode = options.live ? 'live' : 'recorded';
		this.base = options.start;
		for (const [name, length] of Object.entries(options.tracks)) {
			this.tracks.set(name, new Track(options.start, length));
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

	/** False if this is left out. */
	push(name: string, item: Encoded): boolean {
		const { skip } = this;
		const track = this.tracks.get(name)!;
		if (skip && item.time >= skip.from && item.time < skip.to) {
			track.end = Math.max(track.end, item.time);
			return false;
		}
		track.push(item);
		return true;
	}

	/** What has arrived and isn't due yet. */
	queued(name: string): Encoded[] {
		return this.tracks.get(name)!.queued;
	}

	/** Nothing more will come. */
	finish(name: string): void {
		this.tracks.get(name)!.done = true;
	}

	hasRoom(name: string): boolean {
		const track = this.tracks.get(name)!;
		const { skip } = this;
		if (skip && !skip.jumped && track.end < skip.to) return true;
		const ahead = this.ahead(track);
		if (name !== this.options.bulky) return ahead < READ_AHEAD_MS[this.mode];
		if (ahead < BULKY_AHEAD_MS[this.mode]) return true;
		// Both come out of one file, so the other may be further back in it.
		const waiting = [...this.tracks.values()].some(
			(t) => this.needs(t) && this.ahead(t) < HEAD_START_MS[this.mode]
		);
		return waiting && ahead < GAP_MS + LATE_MS;
	}

	/** There is a lot of this track by now, and nothing at all of the bulky one. */
	isAlone(name: string): boolean {
		const { bulky } = this.options;
		if (!bulky || name === bulky || this.tracks.get(bulky)!.first) return false;
		return this.ahead(this.tracks.get(name)!) >= ALONE_MS;
	}

	/** How much of a track there is to play. */
	private ahead({ end }: Track): number {
		const { skip } = this;
		const skipped = skip && !skip.jumped ? Math.max(0, Math.min(end, skip.to) - skip.from) : 0;
		return end - this.position - skipped;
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
		this.catchUp();
		this.jump();

		const position = this.position;
		for (const [name, track] of this.tracks) {
			while (track.first && track.first.time <= position) {
				const item = track.shift();
				this.options.send(name, item, this.startedAt! + item.time - this.base);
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

	/**
	 * Skip some of what piled up while a live stream stood still. Only while
	 * there is enough to go on with, so not more than the source has.
	 */
	private catchUp(): void {
		const ongoing = this.skip && !this.skip.jumped;
		if (this.behind <= (ongoing ? 0 : BEHIND_MS)) return;
		const going = [...this.tracks.values()].filter((t) => !t.done);
		if (!going.length || going.some((t) => this.ahead(t) < BULKY_AHEAD_MS.live)) return;
		// Pictures that are here already have gone to the encoders.
		const pictures = this.tracks.get(this.options.bulky ?? '')?.end;
		const start = pictures ?? Math.min(...going.map(({ end }) => end));
		const from = ongoing ? this.skip!.from : start;
		const to = (ongoing ? this.skip!.to : from) + SKIP_MS;
		this.skip = { from, to, jumped: false };
		for (const track of this.tracks.values()) track.drop(from, to);
		this.behind -= SKIP_MS;
	}

	private jump(): void {
		const { skip } = this;
		if (!skip || skip.jumped || this.position < skip.from) return;
		skip.jumped = true;
		for (const track of this.tracks.values()) track.end = Math.max(track.end, skip.to);
		this.stop(skip.to);
		this.startedAt = this.lastTick;
	}
}
