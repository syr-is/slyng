/**
 * Remembers when each person last posted in a slow channel.
 *
 * The slot is taken before the message is stored, so a burst of requests sent
 * together can't all slip through while the first is still being written.
 */
export class SlowMode {
	private readonly last = new Map<string, number>();

	/**
	 * Seconds left to wait, or 0 when the person may post (which also takes the
	 * slot). `stored` answers for posts made before this process started.
	 */
	async claim(
		channelId: string,
		userId: string,
		seconds: number,
		stored: () => Promise<Date | null>
	): Promise<number> {
		const key = `${channelId} ${userId}`;
		const now = Date.now();
		const known = this.last.get(key);
		const wait = (at: number) => Math.ceil((at + seconds * 1000 - now) / 1000);
		if (known !== undefined && wait(known) > 0) return wait(known);

		this.last.set(key, now);
		if (this.last.size > 10_000) this.forget(now - 6 * 60 * 60 * 1000);
		if (known !== undefined) return 0;

		const before = await stored();
		if (before && wait(before.getTime()) > 0) {
			this.last.set(key, before.getTime());
			return wait(before.getTime());
		}
		return 0;
	}

	private forget(olderThan: number) {
		for (const [key, at] of this.last) if (at < olderThan) this.last.delete(key);
	}
}
