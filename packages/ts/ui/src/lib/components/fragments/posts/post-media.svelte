<script lang="ts">
	// The pictures and videos of a post. Pressing a picture shows it large.
	import { SvelteSet } from 'svelte/reactivity';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import ImageLightbox from '../image-lightbox.svelte';
	import SafeMedia from '../safe-media.svelte';

	const { urls, title, mode }: { urls: string[]; title?: string | null; mode?: string } = $props();

	const isVideo = (url: string) => /\.(mp4|webm|mov|m4v|ogv)(?:[?#]|$)/i.test(url);
	const pictures = $derived(urls.filter((url) => !isVideo(url)));
	const broken = new SvelteSet<string>();
	let shown = $state<number | null>(null);

	const layout = $derived(
		urls.length === 1
			? ''
			: mode === 'carousel'
				? 'grid auto-cols-[80%] grid-flow-col gap-2 overflow-x-auto'
				: 'grid grid-cols-2 gap-1.5'
	);
</script>

<div class="overflow-hidden rounded-xl {layout}">
	{#each urls as url, i (`${i} ${url}`)}
		{#if isVideo(url)}
			<!-- svelte-ignore a11y_media_has_caption -->
			<video
				src={proxied(url)}
				controls
				playsinline
				preload="metadata"
				class="max-h-[32rem] w-full rounded-xl bg-black"
			></video>
		{:else if broken.has(url)}
			<!-- Says why, and offers to load it directly if it is too big. -->
			<SafeMedia src={url} alt={title ?? ''} as="img" class="w-full" />
		{:else}
			<button
				type="button"
				class="block w-full cursor-zoom-in overflow-hidden rounded-xl bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring"
				aria-label="Show picture {i + 1} of {urls.length} large"
				onclick={() => (shown = pictures.indexOf(url))}
			>
				<img
					src={proxied(url)}
					alt={title ?? ''}
					loading="lazy"
					class="w-full {urls.length === 1
						? 'max-h-[32rem] object-contain'
						: 'aspect-square object-cover'}"
					onerror={() => broken.add(url)}
				/>
			</button>
		{/if}
	{/each}
</div>

{#if shown !== null}
	<ImageLightbox
		open
		items={pictures.map((url) => ({ url, filename: title ?? 'Picture', mime_type: 'image/*' }))}
		startIndex={shown}
		onClose={() => (shown = null)}
	/>
{/if}
