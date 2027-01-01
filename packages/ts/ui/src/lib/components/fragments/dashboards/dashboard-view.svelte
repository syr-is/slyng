<script lang="ts">
	import * as Avatar from '@slyng/ui/avatar';
	import { Button } from '@slyng/ui/button';
	import {
		openDashboard,
		openDashboardInApp,
		openDashboardOutside,
		hasDashboardOpener
	} from '@slyng/app-core/stores/dashboards.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import type { DashboardView } from '@slyng/types';
	import { ExternalLink } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';

	/** Loads nothing from the dashboard's website until the person presses Open. */
	let {
		channelId,
		dashboard,
		opened = $bindable(false),
		onClosed
	}: {
		channelId: string;
		dashboard: DashboardView;
		opened?: boolean;
		onClosed?: () => void;
	} = $props();

	let page = $state<{ url: string; origin: string } | null>(null);
	let frame = $state<HTMLIFrameElement>();
	let busy = $state(false);
	// At another origin it is another website, so it closes and asks again.
	const url = $derived(page?.origin === dashboard.origin ? page.url : null);
	$effect(() => {
		opened = !!url;
	});
	const domain = $derived(new URL(dashboard.origin).host);

	async function open(how: () => Promise<void>) {
		busy = true;
		try {
			await how();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't open the dashboard");
		}
		busy = false;
	}
	const here = () =>
		open(async () => {
			const { origin } = dashboard;
			page = { url: await openDashboard(channelId, dashboard), origin };
		});
	const inApp = () =>
		open(async () => {
			await openDashboardInApp(channelId, dashboard);
			onClosed?.();
		});
	const outside = () => open(() => openDashboardOutside(channelId, dashboard));

	function onmessage(event: MessageEvent) {
		if (event.source !== frame?.contentWindow || event.origin !== location.origin) return;
		if (event.data?.type !== 'slyng.dashboard.closed') return;
		page = null;
		onClosed?.();
	}
</script>

<svelte:window {onmessage} />

{#if url}
	<iframe
		bind:this={frame}
		src={url}
		title={dashboard.name}
		class="min-h-0 w-full flex-1 border-0 bg-background"
	></iframe>
{:else}
	<div class="min-h-0 flex-1 overflow-y-auto">
		<div class="mx-auto flex min-h-full max-w-md flex-col items-center justify-center gap-4 p-6">
			<Avatar.Root class="h-16 w-16">
				{#if dashboard.bot_avatar_url}
					<Avatar.Image src={proxied(dashboard.bot_avatar_url)} alt="" />
				{/if}
				<Avatar.Fallback>{dashboard.bot_name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
			</Avatar.Root>
			<div class="max-w-full text-center">
				<h2 class="text-lg font-semibold break-words">{dashboard.name}</h2>
				<p class="text-sm break-words text-muted-foreground">by {dashboard.bot_name}</p>
				<p class="mt-1 font-mono text-sm break-all">{domain}</p>
			</div>
			{#if dashboard.first_time}
				<ul class="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
					<li>This is a website of its own, run by whoever made {dashboard.bot_name}.</li>
					<li>They will see your IP address, as with any website you visit.</li>
					<li>It can recognise you when you come back, but doesn't learn who you are.</li>
				</ul>
			{/if}
			<div class="flex flex-wrap justify-center gap-2">
				<Button class="tap:h-11" disabled={busy} onclick={hasDashboardOpener() ? inApp : here}>
					Open
				</Button>
				<Button class="tap:h-11" variant="outline" disabled={busy} onclick={outside}>
					<ExternalLink class="h-4 w-4" />
					{hasDashboardOpener() ? 'Open in your browser' : 'Open in a tab'}
				</Button>
			</div>
		</div>
	</div>
{/if}
