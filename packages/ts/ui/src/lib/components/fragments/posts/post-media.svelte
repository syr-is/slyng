<script lang="ts">
	// The pictures and videos of a post. Pressing one shows it large.
	import ImageLightbox from '../image-lightbox.svelte';
	import MediaGrid from '../media-grid.svelte';

	const {
		urls,
		title,
		mode,
		author
	}: {
		urls: string[];
		title?: string | null;
		mode?: string;
		author?: { name: string; avatar?: string | null; time?: string };
	} = $props();

	const items = $derived(
		urls.map((url) => ({
			url,
			filename: title || nameOf(url),
			mime_type: /\.(mp4|webm|mov|m4v|ogv)(?:[?#]|$)/i.test(url) ? 'video/*' : 'image/*'
		}))
	);
	let shown = $state<number | null>(null);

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

<MediaGrid
	{items}
	carousel={mode === 'carousel'}
	onOpen={({ url }) => (shown = items.findIndex((item) => item.url === url))}
/>

{#if shown !== null}
	<ImageLightbox open {items} {author} startIndex={shown} onClose={() => (shown = null)} />
{/if}
