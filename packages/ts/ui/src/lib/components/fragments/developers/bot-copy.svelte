<script lang="ts">
	// Settings from another side of the bot to this one, after seeing what changes.
	import { Button } from '@slyng/ui/button';
	import { Input } from '@slyng/ui/input';
	import { mayWith, onIntegrationsChange } from '@slyng/app-core/stores/integrations.svelte';
	import { compareBots, copyBot, proposeCopy } from '@slyng/app-core/stores/sandboxes';
	import type { BotComparison, BotPart, BotView } from '@slyng/types';
	import { onMount, untrack } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { SvelteSet } from 'svelte/reactivity';
	import BotDifference from './bot-difference.svelte';
	import BotProposals from './bot-proposals.svelte';
	import { PART_LABELS } from './parts';
	import { tellProblem } from './problem';
	import SwitchRow from './switch-row.svelte';

	const { bot }: { bot: BotView } = $props();
	const here = $derived(bot.sandbox?.name ?? 'Production');
	const sides = $derived([
		...(bot.production ? [{ did: bot.production.did, name: 'Production' }] : []),
		...(bot.sandboxes ?? []).filter(({ did }) => did !== bot.did)
	]);
	let picked = $state('');
	const from = $derived(sides.find(({ did }) => did === picked)?.did ?? sides[0]?.did);

	let comparison = $state<BotComparison | null>(null);
	let note = $state('');
	let busy = $state(false);
	// Addresses are often different on purpose, so they wait for someone to choose them.
	const chosen = new SvelteSet<BotPart>(['profile', 'commands', 'permissions']);
	const parts = $derived(
		(comparison?.differences ?? []).flatMap(({ part, problem }) =>
			!problem && chosen.has(part) ? [part] : []
		)
	);
	const copies = $derived(mayWith(bot, 'write'));
	const proposes = $derived(!copies && mayWith(bot, 'propose'));

	async function load() {
		const asked = from;
		if (!asked) return;
		try {
			const found = await compareBots(asked, bot.did);
			if (asked === from) comparison = found;
		} catch (err) {
			tellProblem(err, "Couldn't compare them");
		}
	}
	$effect(() => {
		void from;
		comparison = null;
		untrack(() => void load());
	});
	// Whatever changed anywhere may be one of these settings.
	onMount(() => onIntegrationsChange(load));

	async function run() {
		if (!comparison) return;
		busy = true;
		const input = { from: comparison.from.did, parts, fingerprint: comparison.fingerprint };
		try {
			if (copies) await copyBot(bot.did, input);
			else await proposeCopy(bot.did, { ...input, note });
			toast.success(copies ? 'Copied' : 'Proposed. An admin of the team decides about it');
			note = '';
		} catch (err) {
			tellProblem(err, "That didn't work");
		}
		await load();
		busy = false;
	}
</script>

<h1 class="mb-1 text-xl font-semibold">Copy settings</h1>
<p class="mb-6 text-sm text-muted-foreground">
	Bring {here} up to date with another side of the bot. Tokens, keys, secrets, servers, testers and what
	people allowed are never copied.
</p>

{#if !bot.sandbox}<BotProposals {bot} />{/if}

{#if sides.length}
	<label class="mb-4 block space-y-2">
		<span class="block text-sm font-medium">From</span>
		<select
			value={from}
			onchange={(e) => (picked = e.currentTarget.value)}
			class="flex h-11 w-full rounded-md border border-input bg-background px-3 text-base shadow-xs md:text-sm"
		>
			{#each sides as { did, name } (did)}<option value={did}>{name}</option>{/each}
		</select>
	</label>

	{#if comparison && !comparison.differences.length}
		<p class="rounded-lg border border-border p-6 text-center text-sm text-muted-foreground">
			{comparison.from.name} and {comparison.to.name} have the same settings.
		</p>
	{:else if comparison}
		<div class="space-y-3">
			{#each comparison.differences as difference (difference.part)}
				{@const { part, problem } = difference}
				<BotDifference {difference}>
					{#if copies || proposes}
						<SwitchRow
							label={PART_LABELS[part]}
							checked={!problem && chosen.has(part)}
							disabled={!!problem}
							onChange={(on) => (on ? chosen.add(part) : chosen.delete(part))}
						/>
					{:else}
						<h3 class="py-2 text-sm font-medium">{PART_LABELS[part]}</h3>
					{/if}
				</BotDifference>
			{/each}
		</div>
		{#if parts.includes('commands')}
			<p class="mt-3 text-xs text-muted-foreground">
				A program that registers its commands when it starts replaces these again.
			</p>
		{/if}
		{#if proposes}
			<label class="mt-4 block space-y-2">
				<span class="block text-sm font-medium">
					Note <span class="font-normal text-muted-foreground">(optional)</span>
				</span>
				<Input bind:value={note} maxlength={500} autocomplete="off" />
			</label>
		{/if}
		{#if copies || proposes}
			<Button class="mt-4" disabled={busy || !parts.length} onclick={run}>
				{copies ? `Copy to ${here}` : 'Propose'}
			</Button>
		{/if}
	{:else}
		<p class="text-sm text-muted-foreground">Loading…</p>
	{/if}
{/if}
