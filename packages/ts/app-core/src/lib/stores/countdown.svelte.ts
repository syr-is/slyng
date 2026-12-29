/**
 * Whole seconds until a moment, ticking down to 0. Call during component
 * setup; `until` is a timestamp in milliseconds, or 0 for nothing to wait for.
 */
export function createCountdown(until: () => number) {
	let now = $state(Date.now());

	$effect(() => {
		const end = until();
		now = Date.now();
		if (end <= now) return;
		const timer = setInterval(() => {
			now = Date.now();
			if (now >= end) clearInterval(timer);
		}, 250);
		return () => clearInterval(timer);
	});

	return {
		get seconds() {
			return Math.max(0, Math.ceil((until() - now) / 1000));
		}
	};
}
