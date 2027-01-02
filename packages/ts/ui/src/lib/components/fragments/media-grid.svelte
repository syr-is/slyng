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
	// Pictures and videos of a message or post as one album, which takes its shape from
	// them. Their places are known before they load, so nothing moves while they do.
	import { MAX_TILES, layOut, shapeOf } from '@slyng/app-core/utils/album';
	import MediaTile from './media-tile.svelte';

	const {
		items,
		fill = false,
		class: className = '',
		onOpen
	}: {
		items: MediaItem[];
		/** From edge to edge, for cards. Otherwise as small as the pictures allow. */
		fill?: boolean;
		class?: string;
		onOpen: (item: MediaItem) => void;
	} = $props();

	/** In pixels. In a message, several of them have to fit on a phone's screen. */
	const MESSAGE = { width: 512, height: 320 };
	const CARD_HEIGHT = 620;

	// Near enough to the truth until it is measured, right before it is first drawn.
	let measured = $state(Math.min(MESSAGE.width, globalThis.innerWidth ? innerWidth - 90 : 400));

	const shown = $derived(items.slice(0, MAX_TILES));
	const more = $derived(items.length - shown.length);
	const single = $derived(items.length === 1 ? items[0] : null);
	/** Nobody measured it, so it says itself how large it is once it is there. */
	const unknown = $derived(!!single?.url && !(single.width && single.height));
	const album = $derived.by(() => {
		const shapes = shown.map(shapeOf);
		// Nothing has a width while it is hidden.
		const room = Math.max(120, measured);
		if (fill) {
			// A single one may be as high as 4:5, like on every other site.
			const most = single ? room * 1.25 : Math.min(room * 1.1, CARD_HEIGHT);
			return layOut(shapes, { width: room, maxHeight: most, fill });
		}
		// Small pictures aren't blown up.
		const natural = single?.width ? Math.max(120, single.width) : Infinity;
		const width = Math.min(room, MESSAGE.width, natural);
		return layOut(shapes, { width, maxHeight: MESSAGE.height });
	});
	const percent = (part: number) => `${(part * 100).toFixed(3)}%`;
</script>

<div bind:clientWidth={measured} class="w-full {className}">
	{#if unknown && single}
		<div class="overflow-hidden {fill ? '' : 'w-fit max-w-full rounded-xl'}">
			<MediaTile
				item={single}
				label="Show {isVideo(single) ? 'video' : 'picture'} 1 of 1 large"
				natural
				{fill}
				{onOpen}
			/>
		</div>
	{:else}
		<div
			class="relative overflow-hidden {fill ? '' : 'rounded-xl'}"
			style="width: {album.width}px; height: {album.height}px; max-width: 100%"
		>
			{#each shown as item, i (`${i} ${item.url}`)}
				{@const cell = album.cells[i]}
				<div
					class="absolute"
					style="left: {percent(cell.x)}; top: {percent(cell.y)}; width: {percent(
						cell.w
					)}; height: {percent(cell.h)}"
				>
					<MediaTile
						{item}
						label="Show {isVideo(item) ? 'video' : 'picture'} {i + 1} of {items.length} large"
						more={i === shown.length - 1 ? more : 0}
						{onOpen}
					/>
				</div>
			{/each}
		</div>
	{/if}
</div>
