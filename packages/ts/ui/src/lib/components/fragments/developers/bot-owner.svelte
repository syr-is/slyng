<script lang="ts">
	// Whose bot it is, and handing it over. Says nothing to people without a team.
	import * as Dialog from '@slyng/ui/dialog';
	import { Button } from '@slyng/ui/button';
	import { listTeams } from '@slyng/app-core/stores/bot-teams';
	import { mayWith, moveBot } from '@slyng/app-core/stores/integrations.svelte';
	import { mayWithTeam, type BotTeamView, type BotView } from '@slyng/types';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { tellProblem } from './problem';

	const { bot }: { bot: BotView } = $props();
	let teams = $state<BotTeamView[]>([]);
	let to = $state('');
	let moving = $state(false);
	let busy = $state(false);

	onMount(async () => {
		if (bot.role !== 'owner' || bot.sandbox) return;
		try {
			teams = await listTeams();
		} catch (err) {
			tellProblem(err, "Couldn't load your teams");
		}
	});
	const places = $derived([
		...(bot.team ? [{ id: 'me', name: 'Just you' }] : []),
		...teams.filter((team) => team.id !== bot.team?.id && mayWithTeam(team.role, 'add_bot'))
	]);
	const target = $derived(places.find(({ id }) => id === to) ?? places[0]);

	async function move() {
		if (!target) return;
		busy = true;
		try {
			await moveBot(bot.did, target.id === 'me' ? null : target.id);
			toast.success('Moved');
			moving = false;
		} catch (err) {
			tellProblem(err, "Couldn't move it");
		}
		busy = false;
	}
</script>

{#if bot.team || places.length}
	<section
		class="mt-8 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3"
	>
		<p class="min-w-40 flex-1 text-sm">
			Belongs to
			{#if bot.team}
				<a
					class="font-medium text-primary hover:underline"
					href="/developers/teams/{encodeURIComponent(bot.team.id)}">{bot.team.name}</a
				>
			{:else}
				you
			{/if}
		</p>
		{#if mayWith(bot, 'move') && places.length}
			<Button variant="outline" class="h-9" onclick={() => (moving = true)}>Move</Button>
		{/if}
	</section>
{/if}

{#if moving && target}
	<Dialog.Root open onOpenChange={(open) => !open && (moving = false)}>
		<Dialog.Content class="sm:max-w-md">
			<Dialog.Header>
				<Dialog.Title>Move {bot.display_name}?</Dialog.Title>
				<Dialog.Description>
					It goes on running with the same tokens and keys, and its sandboxes come along.
					{target.id === 'me'
						? 'Everyone else in the team loses access, and sandbox tokens they made stop working.'
						: 'People in the team can manage it by their roles, and its owners can move or delete it.'}
				</Dialog.Description>
			</Dialog.Header>
			<label class="space-y-2">
				<span class="block text-sm font-medium">To</span>
				<select
					value={target.id}
					onchange={(e) => (to = e.currentTarget.value)}
					class="flex h-11 w-full rounded-md border border-input bg-background px-3 text-base shadow-xs md:text-sm"
				>
					{#each places as place (place.id)}<option value={place.id}>{place.name}</option>{/each}
				</select>
			</label>
			<Dialog.Footer>
				<Button variant="outline" onclick={() => (moving = false)}>Cancel</Button>
				<Button disabled={busy} onclick={move}>Move</Button>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>
{/if}
