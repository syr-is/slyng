<script lang="ts">
	// Teams and sandboxes that want you. Nobody is added without answering here.
	import { Button } from '@slyng/ui/button';
	import { answerInvitation, listInvitations } from '@slyng/app-core/stores/bot-teams';
	import { onIntegrationsChange } from '@slyng/app-core/stores/integrations.svelte';
	import type { BotInvitation } from '@slyng/types';
	import { onMount } from 'svelte';
	import { tellProblem } from './problem';
	import { roleLabel } from './roles';

	let invitations = $state<BotInvitation[]>([]);
	let busy = $state(false);

	async function load() {
		try {
			invitations = await listInvitations();
		} catch (err) {
			tellProblem(err, "Couldn't load your invitations");
		}
	}
	onMount(() => {
		void load();
		return onIntegrationsChange(load);
	});

	async function answer(id: string, accept: boolean) {
		busy = true;
		try {
			await answerInvitation(id, accept);
		} catch (err) {
			tellProblem(err, "That didn't work");
		}
		await load();
		busy = false;
	}
</script>

{#if invitations.length}
	<section aria-label="Invitations" class="mb-6 space-y-2">
		{#each invitations as one (one.id)}
			<div class="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3">
				<p class="min-w-48 flex-1 text-sm break-words">
					{#if one.kind === 'team'}
						<span class="font-medium">{one.from}</span> invites you to the team
						<span class="font-medium">{one.name}</span>{#if one.role}{' '}as {roleLabel(
								one.role
							)}{/if}
					{:else}
						<span class="font-medium">{one.from}</span> asks you to test
						<span class="font-medium">{one.name}</span>{#if one.sandbox}{' '}({one.sandbox}){/if}
					{/if}
				</p>
				<div class="flex gap-2">
					<Button
						variant="outline"
						class="h-9"
						disabled={busy}
						onclick={() => answer(one.id, false)}
					>
						Refuse
					</Button>
					<Button class="h-9" disabled={busy} onclick={() => answer(one.id, true)}>Accept</Button>
				</div>
			</div>
		{/each}
	</section>
{/if}
