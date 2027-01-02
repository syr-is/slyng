<script lang="ts">
	// Public posts of this site with a hashtag.
	import { Button } from '@slyng/ui/button';
	import { FeedList } from '@slyng/app-core/stores/feed.svelte';
	import { loadAdminStatus } from '@slyng/app-core/stores/instance.svelte';
	import { normalizeTag } from '@slyng/types';
	import { ArrowLeft } from '@lucide/svelte';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import FeedPosts from '../fragments/posts/feed-posts.svelte';

	const tag = $derived(normalizeTag(page.params.tag ?? ''));
	const feed = $derived(tag ? new FeedList({ kind: 'tag', tag }) : null);

	onMount(() => void loadAdminStatus());
</script>

<svelte:head><title>#{tag ?? 'Hashtag'}</title></svelte:head>

<div class="flex h-12 shrink-0 items-center gap-1 border-b border-border px-2">
	<Button
		variant="ghost"
		size="icon"
		class="tap:size-11"
		href="/explore?tab=hashtags"
		aria-label="Back to the hashtags"
	>
		<ArrowLeft />
	</Button>
	<h1 class="min-w-0 truncate text-sm font-semibold">#{tag ?? page.params.tag}</h1>
</div>

<main class="min-w-0 flex-1 overflow-y-auto">
	<div class="mx-auto max-w-2xl p-3 pb-24 sm:p-6 sm:pb-24">
		{#if feed}
			{#key feed}
				<FeedPosts
					{feed}
					emptyTitle="No posts with this hashtag"
					emptyText="Public posts of this site that use it show up here."
				/>
			{/key}
		{:else}
			<p class="text-center text-sm text-muted-foreground">This can't be a hashtag.</p>
		{/if}
	</div>
</main>
