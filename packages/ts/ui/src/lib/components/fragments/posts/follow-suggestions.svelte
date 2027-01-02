<script lang="ts">
	// People on this site who posted lately, for anyone who wonders whom to follow.
	import * as Avatar from '@slyng/ui/avatar';
	import { loadSuggestions } from '@slyng/app-core/stores/feed.svelte';
	import {
		displayName,
		federatedHandle,
		resolveProfile
	} from '@slyng/app-core/stores/profiles.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import type { SuggestedPerson } from '@slyng/types';
	import { onMount, untrack } from 'svelte';
	import FollowButton from '../follow-button.svelte';
	import ProfileHoverCard from '../profile-hover-card.svelte';

	const { large }: { /** While someone follows nobody yet. */ large: boolean } = $props();

	// Whoever gets followed stays, and the size too, so that nothing moves under the pointer.
	const big = untrack(() => large);
	let people = $state.raw<SuggestedPerson[]>([]);
	onMount(async () => {
		// Only an offer: without it the feed works as well.
		people = await loadSuggestions().catch(() => []);
	});
</script>

{#if people.length}
	<section
		aria-label="People to follow"
		class="rounded-2xl border border-border bg-card p-4 shadow-xs"
	>
		<h2 class={big ? 'text-lg font-semibold' : 'text-sm font-medium'}>People to follow</h2>
		{#if big}
			<p class="mt-1 text-sm text-muted-foreground">
				{large ? "You don't follow anyone yet. Pick some" : 'Good start! You can pick some more'} people, and
				what they post shows up here.
			</p>
		{/if}
		<ul
			class={big
				? 'mt-3 grid gap-2 sm:grid-cols-2'
				: '-mx-1 mt-2 flex gap-2 overflow-x-auto px-1 pb-1'}
		>
			{#each people.slice(0, big ? 12 : 8) as { did, instance_url } (did)}
				{@const profile = resolveProfile(did, instance_url)}
				{@const name = displayName(profile, did)}
				<li
					class="flex items-center gap-3 rounded-xl bg-muted/50 p-3 {big
						? 'min-w-0'
						: 'w-60 shrink-0'}"
				>
					<ProfileHoverCard {did} instanceUrl={instance_url}>
						<Avatar.Root class={big ? 'size-11' : 'size-9'}>
							{#if profile.avatar_url}
								<Avatar.Image src={proxied(profile.avatar_url)} alt="" />
							{/if}
							<Avatar.Fallback class="text-xs">{name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
						</Avatar.Root>
					</ProfileHoverCard>
					<div class="min-w-0 flex-1">
						<p class="truncate text-sm font-medium">{name}</p>
						<p class="truncate text-xs text-muted-foreground">{federatedHandle(profile, did)}</p>
					</div>
					<FollowButton {did} provider={instance_url} class="shrink-0 rounded-full tap:h-11" />
				</li>
			{/each}
		</ul>
	</section>
{/if}
