<script lang="ts">
	// A list of posts that stays up to date while it is on screen.
	import { Button } from '@slyng/ui/button';
	import { Skeleton } from '@slyng/ui/skeleton';
	import type { FeedList } from '@slyng/app-core/stores/feed.svelte';
	import { ArrowUp, LoaderCircle, Newspaper } from '@lucide/svelte';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import PostItem from '../post-item.svelte';

	const {
		feed,
		emptyTitle,
		emptyText
	}: {
		/** Opened and closed here. Wrap this in `{#key feed}` if it can change. */
		feed: FeedList;
		emptyTitle: string;
		emptyText: string;
	} = $props();

	let top = $state<HTMLElement | null>(null);

	onMount(() => {
		feed.open();
		return () => feed.close();
	});

	function showNew() {
		feed.showNew();
		top?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
	}

	async function more() {
		try {
			await feed.loadMore();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't load more posts");
		}
	}
</script>

<section aria-label="Posts" aria-busy={feed.loading} class="space-y-4">
	<div bind:this={top} class="scroll-mt-4"></div>
	<div aria-live="polite" class="sticky top-2 z-10 flex justify-center empty:hidden">
		{#if feed.waiting}
			<Button size="sm" class="h-9 rounded-full shadow-md tap:h-11" onclick={showNew}>
				<ArrowUp />
				{feed.waiting === 1 ? '1 new post' : `${feed.waiting} new posts`}
			</Button>
		{/if}
	</div>

	{#if feed.loading}
		{#each [0, 1, 2] as i (i)}
			<div class="space-y-3 rounded-2xl border border-border bg-card p-4">
				<div class="flex items-center gap-3">
					<Skeleton class="size-10 rounded-full" />
					<div class="flex-1 space-y-2">
						<Skeleton class="h-3 w-32" />
						<Skeleton class="h-3 w-20" />
					</div>
				</div>
				<Skeleton class="h-16 w-full rounded-xl" />
			</div>
		{/each}
	{:else if feed.failed}
		<div class="flex flex-col items-center gap-3 rounded-2xl border border-border bg-card p-8 text-center">
			<p class="text-sm">The posts didn't load.</p>
			<Button variant="outline" class="tap:h-11" onclick={() => feed.reload()}>Try again</Button>
		</div>
	{:else}
		{#each feed.items as post (`${post.did}/${post.local_id}`)}
			<PostItem {post} did={post.did} instanceUrl={post.instance_url} />
		{:else}
			{#if !feed.more}
				<div class="flex flex-col items-center gap-2 rounded-2xl border border-border bg-card p-8 text-center">
					<Newspaper class="size-8 text-muted-foreground/50" />
					<p class="text-sm font-medium">{emptyTitle}</p>
					<p class="text-sm text-muted-foreground">{emptyText}</p>
				</div>
			{/if}
		{/each}
		{#if feed.more}
			<div class="flex justify-center">
				<Button variant="outline" class="rounded-full tap:h-11" disabled={feed.loadingMore} onclick={more}>
					{#if feed.loadingMore}<LoaderCircle class="animate-spin" />{/if}
					Load more
				</Button>
			</div>
		{/if}
	{/if}
</section>
