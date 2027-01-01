<script lang="ts">
	import * as Avatar from '@slyng/ui/avatar';
	import { Button } from '@slyng/ui/button';
	import {
		listBotServers,
		mayWith,
		onIntegrationsChange,
		removeBotFromServer,
		type PageParams
	} from '@slyng/app-core/stores/integrations.svelte';
	import { formatAgo } from '@slyng/app-core/utils/date';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import type { BotServerView, BotView } from '@slyng/types';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import ConfirmDialog from '../confirm-dialog.svelte';
	import PaginatedTable from '../paginated-table.svelte';

	const { bot }: { bot: BotView } = $props();
	const mayChange = $derived(mayWith(bot, 'write'));
	let refreshSignal = $state(0);
	let removing = $state<BotServerView | null>(null);
	onMount(() => onIntegrationsChange(() => refreshSignal++));

	async function load(params: PageParams) {
		try {
			return await listBotServers(bot.did, params);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't load the servers");
			throw err;
		}
	}
</script>

<div class="mb-4 flex items-center justify-between gap-4">
	<h1 class="text-xl font-semibold">Servers</h1>
	{#if mayChange}
		<Button href="/bots/{encodeURIComponent(bot.did)}/install" class="h-9">Add to a server</Button>
	{/if}
</div>
<PaginatedTable
	columns={[{ key: 'name', label: 'Server', sortable: true }]}
	{load}
	{refreshSignal}
	rowKey={(s: BotServerView) => s.id}
	initialSort={{ field: 'name', order: 'asc' }}
	searchPlaceholder="Search servers"
	emptyLabel="Not in a server yet"
>
	{#snippet cell(server: BotServerView)}
		<div class="flex items-center gap-3">
			<Avatar.Root class="h-8 w-8 shrink-0">
				{#if server.icon_url}<Avatar.Image src={proxied(server.icon_url)} alt="" />{/if}
				<Avatar.Fallback class="text-xs">{server.name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
			</Avatar.Root>
			<div class="min-w-0">
				<p class="text-sm font-medium break-words">
					{server.name}
					{#if server.test}<span class="font-normal text-muted-foreground">· test server</span>{/if}
				</p>
				<p class="text-xs text-muted-foreground">Joined {formatAgo(server.joined_at)}</p>
			</div>
		</div>
	{/snippet}
	{#snippet actions(server: BotServerView)}
		{#if mayChange}
			<Button
				variant="destructive"
				class="h-9"
				aria-label="Remove from {server.name}"
				onclick={() => (removing = server)}
			>
				Remove
			</Button>
		{/if}
	{/snippet}
</PaginatedTable>

{#if removing}
	{@const { id, name } = removing}
	<ConfirmDialog
		title="Remove {bot.display_name} from {name}?"
		text={bot.sandbox
			? 'Whoever owns the server can add it again.'
			: 'Someone who manages the server can add it again.'}
		action="Remove"
		run={() => removeBotFromServer(bot.did, id)}
		onClose={() => (removing = null)}
	/>
{/if}
