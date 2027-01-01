<script lang="ts">
	import {
		LoaderCircle,
		Pause,
		Play,
		RotateCcw,
		RotateCw,
		SkipBack,
		SkipForward
	} from '@lucide/svelte';
	import type { StreamRemote } from '@slyng/app-core/voice/stream-remote.svelte';
	import { clock } from './clock';

	const { remote, class: className = '' }: { remote: StreamRemote; class?: string } = $props();

	const BACK = 10;
	const FORWARD = 30;
	const KEY_STEP = 5;
	/** Where someone is dragging to, which only counts once they let go. */
	let dragged = $state<number | null>(null);
	const length = $derived(remote.length === null ? null : remote.length / 1000);
	const position = $derived(dragged ?? remote.position / 1000);
	const isPaused = $derived(remote.state?.state === 'paused');
	const isBusy = $derived(remote.waiting !== null || remote.state?.state === 'buffering');

	function onkeydown(event: KeyboardEvent) {
		const isBack = event.key === 'ArrowLeft' || event.key === 'ArrowDown';
		if (!isBack && event.key !== 'ArrowRight' && event.key !== 'ArrowUp') return;
		event.preventDefault();
		remote.skip((isBack ? -KEY_STEP : KEY_STEP) * 1000);
	}

	const button =
		'flex h-7 w-7 min-w-5 items-center justify-center rounded-full hover:bg-white/20 tap:@2xs:h-8 tap:@2xs:w-8 tap:@2xs:shrink-0';
	const icon = 'h-4 w-4 shrink-0';
</script>

<!-- Taps on it aren't meant for what is behind. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
	class="absolute z-10 flex h-8 items-center justify-center gap-0.5 rounded-full bg-black/70 px-1 text-xs text-white tap:@2xs:h-9 {className}"
	role="group"
	aria-label="Playback"
	onclick={(e) => e.stopPropagation()}
>
	{#if remote.has('previous')}
		<button
			type="button"
			class={button}
			aria-label="Previous"
			onclick={() => remote.ask('previous')}
		>
			<SkipBack class={icon} />
		</button>
	{/if}
	{#if remote.has('pause')}
		<button
			type="button"
			class={button}
			aria-label={isPaused ? 'Play' : 'Pause'}
			aria-busy={isBusy}
			onclick={() => remote.toggle()}
		>
			{#if isBusy}<LoaderCircle class="{icon} animate-spin" />
			{:else if isPaused}<Play class={icon} />
			{:else}<Pause class={icon} />{/if}
		</button>
	{:else if isBusy}
		<LoaderCircle class="{icon} mx-1.5 shrink-0 animate-spin" aria-hidden="true" />
	{/if}
	{#if remote.has('next')}
		<button type="button" class={button} aria-label="Next" onclick={() => remote.ask('next')}>
			<SkipForward class={icon} />
		</button>
	{/if}
	{#if length !== null}
		<button
			type="button"
			class={button}
			aria-label="Back {BACK} seconds"
			onclick={() => remote.skip(-BACK * 1000)}
		>
			<RotateCcw class={icon} />
		</button>
		<button
			type="button"
			class={button}
			aria-label="Forward {FORWARD} seconds"
			onclick={() => remote.skip(FORWARD * 1000)}
		>
			<RotateCw class={icon} />
		</button>
		<input
			type="range"
			aria-label="Position"
			aria-valuetext="{clock(position)} of {clock(length)}"
			min="0"
			max={Math.floor(length)}
			step="1"
			class="mx-1 hidden min-w-0 flex-1 accent-white @2xs:block"
			value={position}
			{onkeydown}
			oninput={(e) => (dragged = e.currentTarget.valueAsNumber)}
			onchange={(e) => {
				dragged = null;
				remote.seek(e.currentTarget.valueAsNumber * 1000);
			}}
		/>
		<span class="hidden shrink-0 pr-2 tabular-nums @xs:inline" data-testid="position">
			{clock(position)}<span class="hidden text-white/70 @sm:inline"> / {clock(length)}</span>
		</span>
	{/if}
	<span class="sr-only" role="status">{remote.waiting ? 'Waiting for an answer' : ''}</span>
</div>
