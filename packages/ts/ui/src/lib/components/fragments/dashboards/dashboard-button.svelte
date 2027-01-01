<script lang="ts">
	import { Button } from '@slyng/ui/button';
	import * as Dialog from '@slyng/ui/dialog';
	import { watchDashboards } from '@slyng/app-core/stores/dashboards.svelte';
	import { ChevronRight, LayoutDashboard } from '@lucide/svelte';
	import DashboardView from './dashboard-view.svelte';

	/** For a call, or direct messages with a bot. Shows nothing if there is no dashboard. */
	const { channelId }: { channelId: string } = $props();
	const dashboards = watchDashboards(
		() => channelId,
		() => undefined
	);
	let choosing = $state(false);
	let botDid = $state<string | null>(null);
	let opened = $state(false);
	const dashboard = $derived(
		dashboards.list.length === 1
			? dashboards.list[0]
			: dashboards.list.find((d) => d.bot_did === botDid)
	);

	function close() {
		choosing = false;
		botDid = null;
	}
</script>

{#if dashboards.list.length}
	<Button
		variant="ghost"
		size="icon"
		class="shrink-0"
		aria-label="Dashboards"
		onclick={() => (choosing = true)}
	>
		<LayoutDashboard class="h-4 w-4" />
	</Button>

	<Dialog.Root bind:open={() => choosing, (open) => (open ? (choosing = true) : close())}>
		<Dialog.Content
			class="flex h-[85dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl"
			showCloseButton={!opened}
		>
			<Dialog.Title class={opened ? 'sr-only' : 'px-4 pt-4 text-base'}>
				{dashboard?.name ?? 'Dashboards'}
			</Dialog.Title>
			{#if dashboard}
				<DashboardView {channelId} {dashboard} bind:opened onClosed={close} />
			{:else}
				<ul class="flex-1 space-y-1 overflow-y-auto p-4">
					{#each dashboards.list as d (d.bot_did)}
						<li>
							<button
								type="button"
								class="flex min-h-12 w-full items-center gap-3 rounded-md px-3 py-2 text-left hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
								onclick={() => (botDid = d.bot_did)}
							>
								<span class="min-w-0 flex-1">
									<span class="block truncate text-sm font-medium">{d.name}</span>
									<span class="block truncate text-xs text-muted-foreground">by {d.bot_name}</span>
								</span>
								<ChevronRight class="h-4 w-4 shrink-0 text-muted-foreground" />
							</button>
						</li>
					{/each}
				</ul>
			{/if}
		</Dialog.Content>
	</Dialog.Root>
{/if}
