<script lang="ts">
	// One picture or video of an album. It fills its place, unless it is `natural`.
	import { Play } from '@lucide/svelte';
	import { formatLength } from '@slyng/app-core/utils/date';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import { isVideo, type MediaItem } from './media-grid.svelte';
	import SafeMedia from './safe-media.svelte';

	const {
		item,
		label,
		more = 0,
		natural = false,
		fill = false,
		onOpen
	}: {
		item: MediaItem;
		label: string;
		/** How many didn't fit. */
		more?: number;
		/** In its own size, as nobody knows it yet. */
		natural?: boolean;
		fill?: boolean;
		onOpen: (item: MediaItem) => void;
	} = $props();

	let broken = $state(false);
	let loaded = $state(false);
	let length = $state(0);
	const fit = $derived(
		!natural
			? 'absolute inset-0 size-full object-cover'
			: fill
				? 'h-auto max-h-[80svh] w-full object-cover'
				: 'h-auto max-h-80 w-auto max-w-full object-contain'
	);
	const size = $derived(natural ? 'min-h-20 min-w-20' : 'size-full');
</script>

{#if !item.url}
	<div class="flex items-center justify-center bg-muted/50 text-xs text-muted-foreground {size}">
		Decrypting…
	</div>
{:else if broken}
	<!-- Says why, and offers to load it directly if it is too big. -->
	<div class="overflow-y-auto bg-muted/30 {size}">
		<SafeMedia
			src={item.url}
			alt={item.filename}
			as={isVideo(item) ? 'video' : 'img'}
			videoControls
			class="max-h-full"
		/>
	</div>
{:else}
	<button
		type="button"
		class="group/tile relative block cursor-zoom-in overflow-hidden bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset {size} {natural &&
		fill
			? 'w-full'
			: ''} {loaded || natural ? '' : 'motion-safe:animate-pulse'}"
		aria-label={label}
		onclick={() => onOpen(item)}
	>
		{#if isVideo(item)}
			<!-- svelte-ignore a11y_media_has_caption -->
			<video
				src="{proxied(item.url)}{item.url.startsWith('blob:') ? '' : '#t=0.1'}"
				muted
				playsinline
				preload="metadata"
				class="bg-black {fit} {natural ? 'min-h-32 min-w-48' : ''}"
				onloadedmetadata={(e) => {
					loaded = true;
					length = e.currentTarget.duration;
				}}
				onerror={() => (broken = true)}
			></video>
			{#if !more}
				<span
					class="absolute bottom-1.5 left-1.5 flex h-6 items-center gap-1 rounded-full bg-black/70 px-2 text-xs font-medium text-white tabular-nums"
				>
					<Play class="size-3 fill-current" />
					{#if length && Number.isFinite(length)}{formatLength(length)}{/if}
				</span>
			{/if}
		{:else}
			<img
				src={proxied(item.url)}
				alt={item.filename}
				width={item.width}
				height={item.height}
				loading="lazy"
				draggable={false}
				class="{fit} transition-[filter,opacity] duration-200 group-hover/tile:brightness-90 {loaded
					? ''
					: 'opacity-0'}"
				onload={() => (loaded = true)}
				onerror={() => (broken = true)}
			/>
		{/if}
		{#if more}
			<span
				class="absolute inset-0 flex items-center justify-center bg-black/55 text-2xl font-semibold text-white"
				>+{more}</span
			>
		{/if}
	</button>
{/if}
