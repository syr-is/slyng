<script lang="ts">
	// Pictures and videos one after the other, with the next one peeking in.
	import { ChevronLeft, ChevronRight } from '@lucide/svelte';
	import { shapeOf } from '@slyng/app-core/utils/album';
	import { isVideo, type MediaItem } from './media-grid.svelte';
	import MediaTile from './media-tile.svelte';

	const { items, onOpen }: { items: MediaItem[]; onOpen: (item: MediaItem) => void } = $props();

	let row = $state<HTMLDivElement | null>(null);
	let at = $state(0);
	/** All are as high as the first, so that the text below stays where it is. */
	const shape = $derived(Math.min(1.91, Math.max(0.8, shapeOf(items[0]))));

	function follow() {
		if (!row) return;
		const end = row.scrollLeft + row.clientWidth >= row.scrollWidth - 4;
		const [first, second] = row.children as unknown as HTMLElement[];
		const step = second ? second.offsetLeft - first.offsetLeft : row.clientWidth;
		at = end ? items.length - 1 : Math.round(row.scrollLeft / step);
	}

	function go(to: number) {
		const slide = row?.children[to] as HTMLElement | undefined;
		const first = row?.children[0] as HTMLElement | undefined;
		if (!row || !slide || !first) return;
		const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
		row.scrollTo({
			left: slide.offsetLeft - first.offsetLeft,
			behavior: still ? 'auto' : 'smooth'
		});
	}
</script>

{#snippet arrow(to: number, label: string, Icon: typeof ChevronLeft, side: string)}
	<!-- A finger doesn't need them. -->
	<button
		type="button"
		class="absolute top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white opacity-0 transition-opacity outline-none group-focus-within/swipe:opacity-100 group-hover/swipe:opacity-100 hover:bg-black/80 focus-visible:ring-2 focus-visible:ring-white tap:hidden {side}"
		aria-label={label}
		onclick={() => go(to)}
	>
		<Icon class="size-5" />
	</button>
{/snippet}

<div class="group/swipe relative" role="group" aria-label="{items.length} pictures and videos">
	<div
		bind:this={row}
		class="flex snap-x snap-mandatory scroll-px-4 [scrollbar-width:none] gap-2 overflow-x-auto overscroll-x-contain px-4 [&::-webkit-scrollbar]:hidden"
		onscroll={follow}
	>
		{#each items as item, i (`${i} ${item.url}`)}
			<div
				class="w-[88%] shrink-0 snap-start overflow-hidden rounded-xl"
				style="aspect-ratio: {shape}"
			>
				<MediaTile
					{item}
					label="Show {isVideo(item) ? 'video' : 'picture'} {i + 1} of {items.length} large"
					{onOpen}
				/>
			</div>
		{/each}
	</div>
	<span
		class="pointer-events-none absolute top-2.5 right-[calc(12%+1rem)] rounded-full bg-black/65 px-2.5 py-0.5 text-xs font-medium text-white tabular-nums"
		aria-live="polite">{at + 1} of {items.length}</span
	>
	{#if at > 0}{@render arrow(at - 1, 'Back', ChevronLeft, 'left-6')}{/if}
	{#if at < items.length - 1}{@render arrow(at + 1, 'Next', ChevronRight, 'right-6')}{/if}
</div>
