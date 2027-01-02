<script lang="ts">
	// The hashtags that are used most on this site right now.
	import { Button } from '@slyng/ui/button';
	import { loadPopularTags } from '@slyng/app-core/stores/feed.svelte';
	import { onWsEvent } from '@slyng/app-core/stores/ws.svelte';
	import { Hash, LoaderCircle } from '@lucide/svelte';
	import { WsOp, type FeedUpdate, type PopularTag } from '@slyng/types';
	import { onMount } from 'svelte';

	let tags = $state.raw<PopularTag[] | null>(null);
	let failed = $state(false);

	async function load() {
		failed = false;
		try {
			tags = await loadPopularTags();
		} catch {
			failed = !tags;
		}
	}

	onMount(() => {
		void load();
		let timer: ReturnType<typeof setTimeout> | undefined;
		const soon = () => {
			clearTimeout(timer);
			timer = setTimeout(load, 500 + Math.random() * 1500);
		};
		const off = [
			onWsEvent(WsOp.FEED_UPDATE, (d) => void ((d as FeedUpdate).tags.length && soon())),
			onWsEvent(WsOp.READY, soon)
		];
		return () => {
			clearTimeout(timer);
			off.forEach((stop) => stop());
		};
	});
</script>

{#if tags?.length}
	<p class="mb-3 text-sm text-muted-foreground">Most used here in the last seven days</p>
	<ul class="grid gap-2 sm:grid-cols-2">
		{#each tags as { tag, count } (tag)}
			<li>
				<a
					href="/tags/{encodeURIComponent(tag)}"
					class="flex items-center gap-3 rounded-2xl border border-border bg-card p-4 shadow-xs outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring"
				>
					<Hash class="size-5 shrink-0 text-muted-foreground" />
					<span class="min-w-0 flex-1 truncate font-medium">{tag}</span>
					<span class="shrink-0 text-xs text-muted-foreground">
						{count === 1 ? '1 post' : `${count} posts`}
					</span>
				</a>
			</li>
		{/each}
	</ul>
{:else if failed}
	<div class="flex flex-col items-center gap-3 rounded-2xl border border-border bg-card p-8 text-center">
		<p class="text-sm">The hashtags didn't load.</p>
		<Button variant="outline" class="tap:h-11" onclick={load}>Try again</Button>
	</div>
{:else if tags}
	<div class="flex flex-col items-center gap-2 rounded-2xl border border-border bg-card p-8 text-center">
		<Hash class="size-8 text-muted-foreground/50" />
		<p class="text-sm font-medium">No hashtags this week</p>
		<p class="text-sm text-muted-foreground">Put a # in front of a word in a post to start one.</p>
	</div>
{:else}
	<div class="flex justify-center py-12 text-muted-foreground">
		<LoaderCircle class="size-6 animate-spin" aria-label="Loading" />
	</div>
{/if}
