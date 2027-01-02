<script lang="ts">
	// What one sees first: stories, a box to write in, and posts of those one follows.
	import { FeedList, loadFeedPost } from '@slyng/app-core/stores/feed.svelte';
	import { loadAdminStatus } from '@slyng/app-core/stores/instance.svelte';
	import { onMount } from 'svelte';
	import FeedPosts from '../fragments/posts/feed-posts.svelte';
	import FollowSuggestions from '../fragments/posts/follow-suggestions.svelte';
	import QuickPost from '../fragments/posts/quick-post.svelte';
	import StoryRings from '../fragments/story-rings.svelte';

	const feed = new FeedList({ kind: 'home' });

	// It stays while the feed loads again.
	let ready = $state(false);
	$effect(() => {
		if (!feed.loading) ready = true;
	});

	onMount(() => void loadAdminStatus());

	async function posted({ did, local_id }: { did: string; local_id: string }) {
		try {
			feed.add(await loadFeedPost(did, local_id));
		} catch {
			// The server tells about it as well.
		}
	}
</script>

<svelte:head><title>Home</title></svelte:head>

<div class="flex h-12 shrink-0 items-center border-b border-border px-4">
	<h1 class="text-sm font-semibold">Home</h1>
</div>

<main class="min-w-0 flex-1 overflow-y-auto">
	<div class="mx-auto max-w-2xl space-y-4 p-3 pb-24 sm:p-6 sm:pb-24">
		<StoryRings />
		<QuickPost onPosted={posted} />
		{#if ready}<FollowSuggestions large={feed.followsNobody} />{/if}
		<FeedPosts
			{feed}
			emptyTitle="Nothing here yet"
			emptyText="Follow someone, or write the first post yourself."
		/>
	</div>
</main>
