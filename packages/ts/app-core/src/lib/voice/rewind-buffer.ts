/**
 * The last minutes of a live stream, still encoded, in memory. Everything has
 * the time it was seen or heard live, in milliseconds since 1970, so sound,
 * pictures and subtitles fit together whichever track they came from.
 */

export type RewindKind = 'picture' | 'sound';
export type RewindCodec = 'vp8' | 'vp9' | 'h264' | 'opus';

export interface RewindItem {
	/** In the clock of the format, counting on where the original starts over. */
	readonly rtp: number;
	readonly key: boolean;
	readonly data: ArrayBuffer;
}

/** One track, from when we took it until we left it. */
export interface RewindRun {
	readonly id: number;
	readonly kind: RewindKind;
	readonly codec: RewindCodec;
	readonly items: RewindItem[];
	/** What makes a time out of `rtp`. */
	offset: number;
	/** Whether `offset` is how it was played, rather than a guess from when it arrived. */
	aligned: boolean;
}

export interface RewindEntry {
	readonly run: RewindRun;
	readonly item: RewindItem;
	readonly time: number;
}

export interface RewindLimits {
	ms: number;
	bytes: number;
}

/** How many of each clock are in a millisecond. */
const CLOCK: Record<RewindKind, number> = { picture: 90, sound: 48 };
const WRAP = 2 ** 32;
/** What is kept for each item besides its data, roughly. */
const ITEM_BYTES = 200;
/** More subtitles than any film has in the time that is kept. */
const MOST_TEXTS = 2000;
/** So much of the newest offsets says how a track is played. */
const SAMPLES = 15;

const middle = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1];
const sizeOf = ({ data }: RewindItem) => data.byteLength + ITEM_BYTES;

export class RewindBuffer {
	/** Oldest first. */
	private runs: RewindRun[] = [];
	private readonly open = new Map<number, { run: RewindRun; offsets: number[] }>();
	private texts: { at: number; text: string }[] = [];
	private size = 0;

	get bytes(): number {
		return this.size;
	}

	timeOf(run: RewindRun, item: RewindItem): number {
		return item.rtp / CLOCK[run.kind] + run.offset;
	}

	/** Takes from this track until `close`. */
	start(id: number, kind: RewindKind, codec: RewindCodec): void {
		const run = {
			id,
			kind,
			codec,
			items: [],
			offset: Infinity,
			aligned: false
		};
		this.runs.push(run);
		this.open.set(id, { run, offsets: [] });
	}

	push(id: number, item: { rtp: number; key: boolean; data: ArrayBuffer; at: number }): void {
		const run = this.open.get(id)?.run;
		if (!run) return;
		const { items } = run;
		// Nothing can be made of what comes before the first keyframe.
		if (!items.length && !item.key) return;
		const rtp = this.unwrap(run, item.rtp);
		// Whatever was sent again comes late.
		let place = items.length;
		while (place && items[place - 1].rtp > rtp) place--;
		if (items[place - 1]?.rtp === rtp || (!place && items.length)) return;
		const kept = { rtp, key: item.key, data: item.data };
		items.splice(place, 0, kept);
		this.size += sizeOf(kept);
		if (!run.aligned) run.offset = Math.min(run.offset, item.at - rtp / CLOCK[run.kind]);
	}

	/** This was played at this time. Said often, as any single one is a bit off. */
	align(id: number, rtp: number, at: number): void {
		const known = this.open.get(id);
		if (!known?.run.items.length) return;
		const { run, offsets } = known;
		offsets.push(at - this.unwrap(run, rtp) / CLOCK[run.kind]);
		if (offsets.length > SAMPLES) offsets.shift();
		run.offset = middle(offsets);
		run.aligned = true;
	}

	/** What was shown until here stays. What came while the next was on already doesn't. */
	close(id: number): void {
		const run = this.open.get(id)?.run;
		this.open.delete(id);
		if (!run) return;
		const until = this.endOf(run);
		const from = run.items.findIndex((item) => this.timeOf(run, item) >= until);
		if (from >= 0) this.cut(run, from, run.items.length);
		this.tidy();
	}

	/** Takes out a track that was never shown. */
	discard(id: number): void {
		const run = this.open.get(id)?.run;
		this.open.delete(id);
		if (run) this.cut(run, 0, run.items.length);
		this.tidy();
	}

	clear(): void {
		this.runs = [];
		this.open.clear();
		this.texts = [];
		this.size = 0;
	}

	addText(at: number, text: string): void {
		if (this.texts.at(-1)?.text === text) return;
		this.texts.push({ at, text });
		if (this.texts.length > MOST_TEXTS) this.texts.shift();
	}

	textAt(time: number): string {
		return this.texts.findLast(({ at }) => at <= time)?.text ?? '';
	}

	/** The time of the first thing that can be shown, or null if there is nothing. */
	get from(): number | null {
		const picture = this.first('picture');
		if (picture) return picture.time;
		// The picture is on its way, and sound without it isn't what was seen.
		if (this.runs.some(({ kind }) => kind === 'picture')) return null;
		return this.first('sound')?.time ?? null;
	}

	/** Lets go of what is too old or too much, always up to a keyframe. */
	trim(now: number, { ms, bytes }: RewindLimits): void {
		for (;;) {
			const run = this.runs.find(({ kind, items }) => kind === 'picture' && items.length);
			if (!run) break;
			const { items } = run;
			const next = items.findIndex(({ key }, i) => i > 0 && key);
			const ending = Math.min(
				next < 0 ? Infinity : this.timeOf(run, items[next]),
				this.endOf(run),
				this.open.has(run.id) ? Infinity : this.timeOf(run, items[items.length - 1])
			);
			if (this.size <= bytes && ending > now - ms) break;
			// Without another keyframe the rest is of no use either.
			this.cut(run, 0, next < 0 ? items.length : next);
			this.trimSound(this.first('picture')?.time ?? now);
		}
		this.trimSound(this.first('picture')?.time ?? now - ms);
		if (!this.first('picture')) {
			for (const run of this.runs) {
				let over = 0;
				for (let left = this.size; left > bytes && over < run.items.length; over++) {
					left -= sizeOf(run.items[over]);
				}
				this.cut(run, 0, over);
			}
		}
		const from = this.from ?? now;
		// The one that was on at the beginning is still needed.
		const before = this.texts.findLastIndex(({ at }) => at <= from);
		if (before > 0) this.texts.splice(0, before);
		this.tidy();
	}

	/**
	 * What was on at this time, or the first thing after it. For pictures it is
	 * the keyframe to start from.
	 */
	find(kind: RewindKind, time: number): RewindEntry | null {
		const runs = this.runsOf(kind);
		const at = Math.max(
			0,
			runs.findLastIndex((run) => this.timeOf(run, run.items[0]) <= time)
		);
		for (const run of runs.slice(at)) {
			const item =
				kind === 'picture'
					? (run.items.findLast((i) => i.key && this.timeOf(run, i) <= time) ?? run.items[0])
					: run.items.find((i) => this.timeOf(run, i) >= time);
			if (item && this.timeOf(run, item) < this.endOf(run)) return this.entry(run, item);
		}
		return null;
	}

	/** What comes after this, which may be from another track. */
	next({ run, item, time }: RewindEntry): RewindEntry | null {
		const { items } = run;
		let [low, high] = [0, items.length];
		while (low < high) {
			const half = (low + high) >> 1;
			if (items[half].rtp > item.rtp) high = half;
			else low = half + 1;
		}
		const next = items[low];
		if (next && this.timeOf(run, next) < this.endOf(run)) return this.entry(run, next);
		const runs = this.runsOf(run.kind);
		const after = runs.includes(run)
			? runs[runs.indexOf(run) + 1]
			: runs.find((other) => this.timeOf(other, other.items[0]) > time);
		return after ? this.entry(after, after.items[0]) : null;
	}

	private entry(run: RewindRun, item: RewindItem): RewindEntry {
		return { run, item, time: this.timeOf(run, item) };
	}

	private runsOf(kind: RewindKind): RewindRun[] {
		return this.runs.filter((run) => run.kind === kind && run.items.length);
	}

	private first(kind: RewindKind): RewindEntry | null {
		const run = this.runs.find((one) => one.kind === kind && one.items.length);
		return run ? this.entry(run, run.items[0]) : null;
	}

	/** When the next track of this kind takes over. */
	private endOf(run: RewindRun): number {
		const runs = this.runsOf(run.kind);
		const next = runs[runs.indexOf(run) + 1];
		return next ? this.timeOf(next, next.items[0]) : Infinity;
	}

	private unwrap({ items }: RewindRun, rtp: number): number {
		const last = items[items.length - 1]?.rtp;
		return last === undefined ? rtp : rtp + Math.round((last - rtp) / WRAP) * WRAP;
	}

	private trimSound(before: number): void {
		for (const run of this.runs) {
			if (run.kind !== 'sound') continue;
			const keep = run.items.findIndex((item) => this.timeOf(run, item) >= before);
			this.cut(run, 0, keep < 0 ? run.items.length : keep);
		}
	}

	private cut(run: RewindRun, from: number, to: number): void {
		for (const item of run.items.splice(from, to - from)) this.size -= sizeOf(item);
	}

	private tidy(): void {
		this.runs = this.runs.filter(({ id, items }) => items.length || this.open.has(id));
	}
}
