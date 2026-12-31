<script lang="ts">
	import { watchDashboards } from '@slyng/app-core/stores/dashboards.svelte';
	import type { ChannelData } from '@slyng/app-core/stores/servers.svelte';
	import { LayoutDashboard } from '@lucide/svelte';
	import DashboardView from './dashboard-view.svelte';

	const { channel }: { channel: ChannelData } = $props();
	const dashboards = watchDashboards(
		() => channel.id,
		() => channel.bot_did
	);
	const dashboard = $derived(dashboards.list[0]);
</script>

<div class="flex min-h-0 min-w-0 flex-1 flex-col">
	<div class="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
		<LayoutDashboard class="h-5 w-5 shrink-0 text-muted-foreground" />
		<span class="truncate font-semibold text-foreground">{channel.name || 'dashboard'}</span>
		{#if channel.topic}
			<span class="truncate text-xs text-muted-foreground">{channel.topic}</span>
		{/if}
	</div>
	{#if dashboard}
		{#key channel.id}
			<DashboardView channelId={channel.id} {dashboard} />
		{/key}
	{:else if dashboards.loaded}
		<div class="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
			<LayoutDashboard class="h-10 w-10 text-muted-foreground/30" />
			<p class="text-sm font-medium">
				{dashboards.failed ? "Couldn't load this dashboard" : 'This dashboard is gone'}
			</p>
			<p class="max-w-sm text-sm text-muted-foreground">
				{dashboards.failed
					? 'Check your connection, then open the channel again.'
					: 'Its bot left the server, or has no dashboard for channels anymore.'}
			</p>
		</div>
	{/if}
</div>
