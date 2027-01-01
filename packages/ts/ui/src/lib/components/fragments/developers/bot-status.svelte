<script lang="ts">
	import { getBotStatus, onIntegrationsChange } from '@slyng/app-core/stores/integrations.svelte';
	import { BOT_DAYS, type BotStatus, type BotView } from '@slyng/types';
	import { onMount } from 'svelte';
	import EventLine from './event-line.svelte';
	import { tellProblem } from './problem';

	const { bot }: { bot: BotView } = $props();
	let status = $state<BotStatus | null>(null);

	async function load(quiet = false) {
		try {
			status = await getBotStatus(bot.did);
		} catch (err) {
			if (!quiet) tellProblem(err, "Couldn't load the status");
		}
	}
	onMount(() => {
		void load();
		// Nothing is sent for each command someone uses.
		const timer = setInterval(() => document.hidden || load(true), 15_000);
		const stop = onIntegrationsChange(() => load());
		return () => {
			clearInterval(timer);
			stop();
		};
	});

	const sum = (what: 'commands' | 'errors') =>
		status?.days.reduce((all, day) => all + day[what], 0) ?? 0;
	const used = $derived(status?.days.filter((day) => day.commands || day.errors).reverse() ?? []);
	const dayName = (day: string) =>
		new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
			weekday: 'short',
			day: 'numeric',
			month: 'short',
			timeZone: 'UTC'
		});
	const facts = $derived(
		status
			? [
					{ label: 'Servers', value: status.servers },
					{ label: 'Calls now', value: status.calls },
					{ label: 'Commands', value: sum('commands') },
					{ label: 'Not answered', value: sum('errors') }
				]
			: []
	);
</script>

<h1 class="mb-4 text-xl font-semibold">Status</h1>
{#if status}
	<p class="mb-4 flex items-center gap-2 text-sm">
		<span
			class="h-2.5 w-2.5 shrink-0 rounded-full {status.connected_since
				? 'bg-green-500'
				: 'bg-muted-foreground/40'}"
		></span>
		{#if status.connected_since}
			Connected since {new Date(status.connected_since).toLocaleString(undefined, {
				dateStyle: 'medium',
				timeStyle: 'short'
			})}{status.connections > 1 ? `, from ${status.connections} programs` : ''}
		{:else}
			Not connected
		{/if}
	</p>
	<dl class="grid grid-cols-2 gap-2 sm:grid-cols-4">
		{#each facts as { label, value } (label)}
			<div class="flex flex-col-reverse rounded-lg border border-border bg-card p-3">
				<dt class="text-xs text-muted-foreground">{label}</dt>
				<dd class="text-xl font-semibold tabular-nums">{value.toLocaleString()}</dd>
			</div>
		{/each}
	</dl>
	<p class="mt-2 text-xs text-muted-foreground">
		Commands of the last {BOT_DAYS} days. Only how many there were is kept, not who used them.
	</p>

	{#if used.length}
		<table class="mt-6 w-full text-sm">
			<thead class="text-left text-xs text-muted-foreground">
				<tr class="border-b border-border">
					<th class="py-2 font-medium">Day</th>
					<th class="py-2 text-right font-medium">Commands</th>
					<th class="py-2 text-right font-medium">Not answered</th>
				</tr>
			</thead>
			<tbody class="divide-y divide-border">
				{#each used as { day, commands, errors } (day)}
					<tr>
						<td class="py-2">{dayName(day)}</td>
						<td class="py-2 text-right tabular-nums">{commands.toLocaleString()}</td>
						<td class="py-2 text-right tabular-nums {errors ? 'text-destructive' : ''}">
							{errors.toLocaleString()}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}

	<h2 class="mt-8 mb-2 text-sm font-medium">Tokens, keys and secrets</h2>
	{#if status.events.length}
		<ul class="divide-y divide-border rounded-lg border border-border bg-card">
			{#each status.events as event (event.id)}<li class="p-3"><EventLine {event} /></li>{/each}
		</ul>
	{:else}
		<p class="text-sm text-muted-foreground">Nothing has changed yet.</p>
	{/if}
{:else}
	<p class="text-sm text-muted-foreground">Loading…</p>
{/if}
