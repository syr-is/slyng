<script lang="ts">
	import { Progress } from '@slyng/ui/progress';
	import { createCountdown } from '@slyng/app-core/stores/countdown.svelte';
	import type { Transfer } from '@slyng/types';

	const {
		transfer,
		uploaded = null,
		note
	}: {
		transfer: Transfer | null;
		/** Percent sent, while the file is still going up. */
		uploaded?: number | null;
		/** What they can do while they wait. */
		note: string;
	} = $props();

	// Reading `transfer` itself, not just the number, restarts it with every update.
	const due = $derived.by(() => {
		const eta = transfer?.status === 'working' ? transfer.eta_seconds : null;
		return eta === null ? 0 : Date.now() + eta * 1000;
	});
	const left = createCountdown(() => due);

	function timeLeft(seconds: number): string {
		if (seconds < 60) return 'Less than a minute left.';
		const minutes = Math.round(seconds / 60);
		if (minutes < 90) return `About ${minutes} minute${minutes === 1 ? '' : 's'} left.`;
		return `About ${Math.round(minutes / 60)} hours left.`;
	}

	const text = $derived.by(() => {
		if (uploaded !== null) return `Uploading, ${Math.floor(uploaded)}% done.`;
		if (transfer?.status === 'working') {
			return due ? timeLeft(left.seconds) : 'Working out how long this will take.';
		}
		const ahead = transfer?.ahead ?? 0;
		if (!ahead) return 'Starting soon.';
		return ahead === 1 ? '1 person ahead of you.' : `${ahead} people ahead of you.`;
	});
	const percent = $derived(uploaded ?? (transfer?.status === 'working' ? transfer.progress : 0));
</script>

<div class="space-y-2">
	<Progress value={percent} aria-label="Progress" />
	<p class="text-sm text-muted-foreground">{text} {note}</p>
</div>
