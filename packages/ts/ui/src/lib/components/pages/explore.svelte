<script lang="ts">
	// What is public on this site: posts, servers and hashtags.
	import { Button } from '@slyng/ui/button';
	import * as Tabs from '@slyng/ui/tabs';
	import { FeedList } from '@slyng/app-core/stores/feed.svelte';
	import { loadAdminStatus } from '@slyng/app-core/stores/instance.svelte';
	import { Bot } from '@lucide/svelte';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import FeedPosts from '../fragments/posts/feed-posts.svelte';
	import PopularTags from '../fragments/posts/popular-tags.svelte';
	import PublicServers from '../fragments/public-servers.svelte';
	import SiteReportDialog from '../fragments/site-report-dialog.svelte';
	import type { ListedServer } from '@slyng/types';

	const TABS = [
		{ value: 'posts', label: 'Posts' },
		{ value: 'servers', label: 'Servers' },
		{ value: 'hashtags', label: 'Hashtags' }
	];
	const asked = $derived(page.url.searchParams.get('tab'));
	const tab = $derived(TABS.find((t) => t.value === asked)?.value ?? 'posts');
	const feed = new FeedList({ kind: 'explore' });
	let reporting = $state<ListedServer | null>(null);

	onMount(() => void loadAdminStatus());

	const show = (value: string) =>
		goto(value === 'posts' ? '/explore' : `/explore?tab=${value}`, {
			replaceState: true,
			keepFocus: true,
			noScroll: true
		});
</script>

<svelte:head><title>Explore</title></svelte:head>

<div class="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
	<h1 class="text-sm font-semibold">Explore</h1>
	<Button variant="ghost" size="sm" class="tap:h-11" href="/bots"><Bot /> Public bots</Button>
</div>

<main class="min-w-0 flex-1 overflow-y-auto">
	<div class="mx-auto max-w-2xl p-3 pb-24 sm:p-6 sm:pb-24">
		<Tabs.Root value={tab} onValueChange={show} class="gap-4">
			<Tabs.List class="w-full tap:h-11">
				{#each TABS as { value, label } (value)}
					<Tabs.Trigger {value}>{label}</Tabs.Trigger>
				{/each}
			</Tabs.List>
			<Tabs.Content value="posts">
				{#if tab === 'posts'}
					<FeedPosts
						{feed}
						emptyTitle="No public posts yet"
						emptyText="Public posts of everyone on this site show up here."
					/>
				{/if}
			</Tabs.Content>
			<Tabs.Content value="servers">
				{#if tab === 'servers'}<PublicServers onReport={(server) => (reporting = server)} />{/if}
			</Tabs.Content>
			<Tabs.Content value="hashtags">
				{#if tab === 'hashtags'}<PopularTags />{/if}
			</Tabs.Content>
		</Tabs.Root>
	</div>
</main>

{#if reporting}
	<SiteReportDialog
		kind="server"
		id={reporting.id}
		title={reporting.name}
		onClose={() => (reporting = null)}
	/>
{/if}
