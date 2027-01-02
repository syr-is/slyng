<script lang="ts">
	// The pictures and videos of a post, as an album or to swipe through. Pressing one
	// shows it large.
	import type { MediaSize } from '@slyng/types';
	import ImageLightbox from '../image-lightbox.svelte';
	import MediaGrid from '../media-grid.svelte';
	import MediaSwipe from '../media-swipe.svelte';

	const {
		urls,
		sizes = [],
		title,
		mode,
		author
	}: {
		urls: string[];
		/** Of those that were measured. Other sites don't say. */
		sizes?: MediaSize[];
		title?: string | null;
		mode?: string;
		author?: { name: string; avatar?: string | null; time?: string };
	} = $props();

	const items = $derived(
		urls.map((url) => {
			const size = sizes.find((s) => s.url === url);
			return {
				url,
				filename: title || nameOf(url),
				mime_type: /\.(mp4|webm|mov|m4v|ogv)(?:[?#]|$)/i.test(url) ? 'video/*' : 'image/*',
				width: size?.width,
				height: size?.height
			};
		})
	);
	let shown = $state<number | null>(null);
	const open = (item: { url?: string }) => (shown = items.findIndex(({ url }) => url === item.url));

	/** The name at the end of an address. */
	function nameOf(url: string): string {
		const name = url.split(/[?#]/)[0].split('/').pop() ?? '';
		try {
			return decodeURIComponent(name) || 'Picture';
		} catch {
			return name;
		}
	}
</script>

{#if mode === 'carousel' && items.length > 1}
	<MediaSwipe {items} onOpen={open} />
{:else}
	<MediaGrid {items} fill onOpen={open} />
{/if}

{#if shown !== null}
	<ImageLightbox open {items} {author} startIndex={shown} onClose={() => (shown = null)} />
{/if}
