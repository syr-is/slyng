/** So many a second, with room for a burst. Kept in memory, per key. */
export class RateLimit {
	private readonly buckets = new Map<string, { left: number; at: number }>();

	constructor(
		private readonly perSecond: number,
		private readonly burst: number
	) {}

	/** 0 when it may go ahead, otherwise how many milliseconds to wait. */
	take(key: string, now = Date.now()): number {
		const bucket = this.buckets.get(key) ?? { left: this.burst, at: now };
		const left = Math.min(this.burst, bucket.left + ((now - bucket.at) / 1000) * this.perSecond);
		if (left < 1) return Math.ceil(((1 - left) / this.perSecond) * 1000);
		if (this.buckets.size > 10_000) this.forgetIdle(now);
		this.buckets.set(key, { left: left - 1, at: now });
		return 0;
	}

	/** A bucket that has filled up again says nothing. */
	private forgetIdle(now: number): void {
		const full = (this.burst / this.perSecond) * 1000;
		for (const [key, { at }] of this.buckets) if (now - at > full) this.buckets.delete(key);
	}
}
