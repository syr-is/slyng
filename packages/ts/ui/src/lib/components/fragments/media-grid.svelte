<script lang="ts" module>
	/** A picture or video to show. Without `url` it is still being decrypted. */
	export interface MediaItem {
		url?: string;
		filename: string;
		mime_type: string;
		width?: number;
		height?: number;
	}
	export const isVideo = (item: { mime_type: string }) => item.mime_type.startsWith('video/');
</script>

<script lang="ts">
	// Pictures and videos of a message or post in one frame of a fixed shape, however
	// many there are. Pressing one is for the caller, who opens the viewer with it.
	import { Play } from '@lucide/svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import SafeMedia from './safe-media.svelte';

	const {
		items,
		carousel = false,
		class: className = '',
		onOpen
	}: {
		items: MediaItem[];
		/** In a row to scroll through, each in its own shape. */
		carousel?: boolean;
		class?: string;
		onOpen: (item: MediaItem) => void;
	} = $props();

	const MAX = 4;
	const broken = new SvelteSet<string>();
	const row = $derived(carousel && items.length > 1);
	const shown = $derived(row ? items : items.slice(0, MAX));
	const more = $derived(items.length - shown.length);
	const frame = $derived(
		row
			? 'flex snap-x gap-1.5 overflow-x-auto'
			: shown.length === 1
				? 'w-fit max-w-full'
				: `grid w-full grid-cols-2 gap-1 ${shown.length === 2 ? 'aspect-[2/1]' : 'grid-rows-2 aspect-[16/10]'}`
	);
	const fit = $derived(
		row
			? 'h-64 w-auto max-w-[85vw] object-cover'
			: shown.length === 1
				? 'h-auto max-h-80 w-auto max-w-full object-contain'
				: 'absolute inset-0 size-full object-cover'
	);
</script>

<div class="overflow-hidden rounded-xl {frame} {className}">
	{#each shown as item, i (`${i} ${item.url}`)}
		{@const tile = `relative min-h-0 min-w-0 overflow-hidden ${row ? 'shrink-0 snap-start rounded-xl' : ''} ${
			shown.length === 3 && !row && i === 0 ? 'row-span-2' : ''
		}`}
		{#if !item.url}
			<div
				class="flex min-h-20 min-w-40 items-center justify-center bg-muted/50 text-xs text-muted-foreground {tile}"
			>
				Decrypting…
			</div>
		{:else if broken.has(item.url)}
			<!-- Says why, and offers to load it directly if it is too big. -->
			<div class="bg-muted/30 {tile}">
				<SafeMedia
					src={item.url}
					alt={item.filename}
					as={isVideo(item) ? 'video' : 'img'}
					videoControls
					class="max-h-full overflow-y-auto"
				/>
			</div>
		{:else}
			<button
				type="button"
				class="group/tile block cursor-zoom-in bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset {tile}"
				aria-label="Show {isVideo(item) ? 'video' : 'picture'} {i + 1} of {items.length} large"
				onclick={() => onOpen(item)}
			>
				{#if isVideo(item)}
					<!-- svelte-ignore a11y_media_has_caption -->
					<video
						src="{proxied(item.url)}{item.url.startsWith('blob:') ? '' : '#t=0.1'}"
						muted
						playsinline
						preload="metadata"
						class="bg-black {fit} {shown.length === 1 ? 'min-h-32 min-w-48' : ''}"
						onerror={() => broken.add(item.url ?? '')}
					></video>
					<span class="absolute inset-0 flex items-center justify-center">
						<span class="flex size-12 items-center justify-center rounded-full bg-black/60 text-white">
							<Play class="ml-0.5 size-5 fill-current" />
						</span>
					</span>
				{:else}
					<img
						src={proxied(item.url)}
						alt={item.filename}
						width={item.width}
						height={item.height}
						loading="lazy"
						draggable={false}
						class="{fit} transition-[filter] group-hover/tile:brightness-90"
						onerror={() => broken.add(item.url ?? '')}
					/>
				{/if}
				{#if more > 0 && i === shown.length - 1}
					<span
						class="absolute inset-0 flex items-center justify-center bg-black/55 text-2xl font-semibold text-white"
						>+{more}</span
					>
				{/if}
			</button>
		{/if}
	{/each}
</div>
