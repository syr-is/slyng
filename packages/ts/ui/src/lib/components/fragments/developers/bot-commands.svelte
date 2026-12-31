<script lang="ts">
	import {
		listBotCommands,
		onIntegrationsChange,
		type PageParams
	} from '@slyng/app-core/stores/integrations.svelte';
	import type { BotCommandView, BotView } from '@slyng/types';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import PaginatedTable from '../paginated-table.svelte';

	const { bot }: { bot: BotView } = $props();
	let refreshSignal = $state(0);
	onMount(() => onIntegrationsChange(() => refreshSignal++));

	async function load(params: PageParams) {
		try {
			return await listBotCommands(bot.did, params);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't load the commands");
			throw err;
		}
	}

	const optionText = ({ options }: BotCommandView) =>
		options.map((o) => (o.type !== 'subcommand' && o.required ? `${o.name}*` : o.name)).join(', ');
</script>

<h1 class="mb-1 text-xl font-semibold">Commands</h1>
<p class="mb-4 text-sm text-muted-foreground">
	What the bot has registered. Commands are set by its code, so there is nothing to change here.
</p>
<PaginatedTable
	columns={[
		{ key: 'name', label: 'Command', sortable: true },
		{ key: 'where', label: 'Where' }
	]}
	{load}
	{refreshSignal}
	rowKey={(c: BotCommandView) => c.id}
	initialSort={{ field: 'name', order: 'asc' }}
	searchPlaceholder="Search commands"
	emptyLabel="No commands yet"
>
	{#snippet cell(command: BotCommandView, key: string)}
		{#if key === 'name'}
			<p class="font-mono text-sm break-all">/{command.name}</p>
			<p class="text-xs break-words text-muted-foreground">{command.description}</p>
			{#if command.options.length}
				<p class="font-mono text-xs break-words text-muted-foreground">{optionText(command)}</p>
			{/if}
		{:else}
			<span class="text-xs break-words">
				{command.server_id ? (command.server_name ?? 'A deleted server') : 'Everywhere'}
			</span>
		{/if}
	{/snippet}
</PaginatedTable>
