<script lang="ts">
	// One kind of settings, as it is and as it would be.
	import type { BotDifference } from '@slyng/types';
	import type { Snippet } from 'svelte';
	import { diffLines, PART_LABELS } from './parts';

	const { difference, children }: { difference: BotDifference; children?: Snippet } = $props();
	const lines = $derived(diffLines(difference.now, difference.then));
	const LOOKS = {
		same: 'text-muted-foreground',
		added: 'bg-green-500/10 text-green-800 dark:text-green-300',
		removed: 'bg-destructive/10 text-destructive'
	};
	const SIGNS = { same: ' ', added: '+', removed: '−' };
	const SPOKEN = { same: '', added: 'New: ', removed: 'Goes: ' };
</script>

<section
	aria-label={PART_LABELS[difference.part]}
	class="overflow-hidden rounded-lg border border-border bg-card"
>
	<div class="px-3 py-1">
		{#if children}{@render children()}{:else}
			<h3 class="py-2 text-sm font-medium">{PART_LABELS[difference.part]}</h3>
		{/if}
	</div>
	<ul class="max-h-72 overflow-y-auto border-t border-border py-1 font-mono text-xs">
		{#each lines as { text, change }, i (i)}
			<li class="flex gap-2 px-3 py-0.5 {LOOKS[change]}">
				<span aria-hidden="true" class="w-2 shrink-0">{SIGNS[change]}</span>
				<span class="min-w-0 break-words whitespace-pre-wrap">
					<span class="sr-only">{SPOKEN[change]}</span>{text}
				</span>
			</li>
		{/each}
	</ul>
	{#if difference.left_out.length || difference.problem}
		<p class="border-t border-border px-3 py-2 text-xs break-words text-muted-foreground">
			{#if difference.problem}
				Can't be copied: {difference.problem}.
			{:else}
				Stays behind, as it is on somebody's own computer: {difference.left_out.join(', ')}.
			{/if}
		</p>
	{/if}
</section>
