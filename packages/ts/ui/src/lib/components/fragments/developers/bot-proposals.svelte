<script lang="ts">
	// What developers of a team want in Production, for its admins to decide.
	import { Button } from '@slyng/ui/button';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import { mayWith, onIntegrationsChange } from '@slyng/app-core/stores/integrations.svelte';
	import {
		approveProposal,
		listProposals,
		refuseProposal,
		withdrawProposal
	} from '@slyng/app-core/stores/sandboxes';
	import { formatAgo } from '@slyng/app-core/utils/date';
	import type { BotProposal, BotView } from '@slyng/types';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import BotDifference from './bot-difference.svelte';
	import { PART_LABELS } from './parts';
	import { tellProblem } from './problem';

	const { bot }: { bot: BotView } = $props();
	const auth = getAuth();
	const decides = $derived(mayWith(bot, 'write'));
	let proposals = $state<BotProposal[]>([]);
	let busy = $state(false);
	const open = $derived(proposals.filter(({ state }) => state === 'open'));
	const decided = $derived(proposals.filter(({ state }) => state !== 'open'));
	const STATES = {
		open: 'Open',
		approved: 'Approved',
		refused: 'Refused',
		withdrawn: 'Taken back'
	};

	async function load() {
		try {
			proposals = await listProposals(bot.did);
		} catch (err) {
			tellProblem(err, "Couldn't load the proposals");
		}
	}
	onMount(() => {
		void load();
		return onIntegrationsChange(load);
	});

	async function run(change: () => Promise<unknown>, done: string) {
		busy = true;
		try {
			await change();
			toast.success(done);
		} catch (err) {
			tellProblem(err, "That didn't work");
		}
		await load();
		busy = false;
	}
	const partsOf = ({ parts }: BotProposal) => parts.map((part) => PART_LABELS[part]).join(', ');
</script>

{#each open as one (one.id)}
	<section
		aria-label="Proposal of {one.proposed_by.name}"
		class="mb-6 space-y-3 rounded-lg border border-primary/40 p-3"
	>
		<div>
			<p class="text-sm break-words">
				<span class="font-medium">{one.proposed_by.name}</span> proposes to copy from
				<span class="font-medium">{one.sandbox?.name}</span>: {partsOf(one)}
			</p>
			<p class="text-xs text-muted-foreground">{formatAgo(one.created_at)}</p>
			{#if one.note}<p class="mt-2 text-sm break-words whitespace-pre-wrap">{one.note}</p>{/if}
			{#if one.changed}
				<p class="mt-2 text-sm text-destructive">
					Something has changed since it was proposed. This is how it is now.
				</p>
			{/if}
		</div>
		{#each one.comparison?.differences.filter( ({ part }) => one.parts.includes(part) ) ?? [] as difference (difference.part)}
			<BotDifference {difference} />
		{:else}
			<p class="text-sm text-muted-foreground">Production has all of it already.</p>
		{/each}
		<div class="flex flex-wrap gap-2">
			{#if decides}
				<Button
					disabled={busy || !one.comparison}
					onclick={() => {
						const { fingerprint } = one.comparison ?? { fingerprint: '' };
						void run(() => approveProposal(bot.did, one.id, fingerprint), 'Copied to Production');
					}}
				>
					Approve
				</Button>
				<Button
					variant="outline"
					disabled={busy}
					onclick={() => run(() => refuseProposal(bot.did, one.id), 'Refused')}
				>
					Refuse
				</Button>
			{/if}
			{#if one.proposed_by.did === auth.identity?.did}
				<Button
					variant="outline"
					disabled={busy}
					onclick={() => run(() => withdrawProposal(bot.did, one.id), 'Taken back')}
				>
					Take back
				</Button>
			{/if}
		</div>
	</section>
{/each}

{#if decided.length}
	<details class="mb-6 rounded-lg border border-border bg-card p-3 text-sm">
		<summary class="cursor-pointer font-medium">Earlier proposals</summary>
		<ul class="mt-2 divide-y divide-border">
			{#each decided as one (one.id)}
				<li class="py-2">
					<p class="break-words">
						{STATES[one.state]}{one.decided_by && one.state !== 'withdrawn'
							? ` by ${one.decided_by.name}`
							: ''}: {partsOf(one)}
					</p>
					<p class="text-xs text-muted-foreground">
						Proposed by {one.proposed_by.name} · {formatAgo(one.decided_at ?? one.created_at)}
					</p>
				</li>
			{/each}
		</ul>
	</details>
{/if}
