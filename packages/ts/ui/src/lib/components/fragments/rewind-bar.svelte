<script lang="ts">
	import { RotateCcw } from '@lucide/svelte';
	import type { Rewind } from '@slyng/app-core/voice/rewind.svelte';

	const { rewind, class: className = '' }: { rewind: Rewind; class?: string } = $props();

	const STEP = 10;
	/** Where someone is dragging to, which only counts once they let go. */
	let dragged = $state<number | null>(null);
	const behind = $derived(dragged === null ? rewind.behind : -dragged);
	const isLive = $derived(behind < 1);

	function clock(seconds: number): string {
		const whole = Math.round(seconds);
		return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
	}
</script>

<!-- Taps on it aren't meant for what is behind. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
	class="absolute z-10 flex h-8 items-center gap-2 rounded-full bg-black/70 px-1 text-xs text-white {className}"
	role="group"
	aria-label="Rewind"
	onclick={(e) => e.stopPropagation()}
>
	<button
		type="button"
		class="flex h-7 shrink-0 items-center gap-1 rounded-full px-2 hover:bg-white/20"
		aria-label="Back 10 seconds"
		onclick={() => rewind.back(STEP)}
	>
		<RotateCcw class="h-3.5 w-3.5" /><span class="hidden @3xs:inline">10 s</span>
	</button>
	<input
		type="range"
		aria-label="How far back"
		aria-valuetext={isLive ? 'Live' : `${clock(behind)} behind`}
		min={-Math.ceil(rewind.available)}
		max="0"
		step="1"
		class="hidden min-w-0 flex-1 accent-white @3xs:block"
		value={-behind}
		oninput={(e) => (dragged = e.currentTarget.valueAsNumber)}
		onchange={(e) => {
			dragged = null;
			rewind.to(-e.currentTarget.valueAsNumber);
		}}
	/>
	<span class="ml-auto shrink-0 tabular-nums" data-testid="behind">
		{isLive ? '' : `-${clock(behind)}`}
	</span>
	<button
		type="button"
		class="flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2 enabled:bg-white/20 enabled:hover:bg-white/30"
		disabled={rewind.behind === 0}
		onclick={() => rewind.live()}
	>
		<span class="h-2 w-2 rounded-full {isLive ? 'bg-red-500' : 'bg-white/50'}"></span>Live
	</button>
</div>
