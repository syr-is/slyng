<script lang="ts">
	import { listTeamActivity } from '@slyng/app-core/stores/bot-teams';
	import {
		onIntegrationsChange,
		type PageParams
	} from '@slyng/app-core/stores/integrations.svelte';
	import type { BotEvent, BotTeamView } from '@slyng/types';
	import { onMount } from 'svelte';
	import PaginatedTable from '../paginated-table.svelte';
	import EventLine from './event-line.svelte';
	import { tellProblem } from './problem';

	const { team }: { team: BotTeamView } = $props();
	let refreshSignal = $state(0);
	onMount(() => onIntegrationsChange(() => refreshSignal++));

	async function load(params: PageParams) {
		try {
			return await listTeamActivity(team.id, params);
		} catch (err) {
			tellProblem(err, "Couldn't load what happened");
			throw err;
		}
	}
</script>

<h1 class="mb-1 text-xl font-semibold">Activity</h1>
<p class="mb-4 text-sm text-muted-foreground">Who changed what in the team and its bots.</p>
<PaginatedTable
	columns={[{ key: 'what', label: 'What happened' }]}
	{load}
	{refreshSignal}
	rowKey={(event: BotEvent) => event.id}
	searchable={false}
	emptyLabel="Nothing yet"
>
	{#snippet cell(event: BotEvent)}
		<EventLine {event} />
	{/snippet}
</PaginatedTable>
