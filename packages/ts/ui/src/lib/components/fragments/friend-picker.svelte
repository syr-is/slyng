<script lang="ts">
	import * as Avatar from '@slyng/ui/avatar';
	import { Input } from '@slyng/ui/input';
	import { displayName, resolveProfile } from '@slyng/app-core/stores/profiles.svelte';
	import { getRelations } from '@slyng/app-core/stores/relations.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import type { Snippet } from 'svelte';

	/** Your friends, searchable, with whatever `action` puts on each row. */
	const {
		exclude = [],
		empty,
		action
	}: { exclude?: string[]; empty: string; action: Snippet<[did: string, name: string]> } = $props();

	const relations = getRelations();
	let search = $state('');

	const friends = $derived(
		[...relations.friends]
			.filter((did) => !exclude.includes(did))
			.map((did) => {
				const profile = resolveProfile(did, relations.instanceFor(did));
				return { did, profile, name: displayName(profile, did) };
			})
			.sort((a, b) => a.name.localeCompare(b.name))
	);
	const shown = $derived(
		friends.filter((f) => f.name.toLowerCase().includes(search.trim().toLowerCase()))
	);
</script>

{#if friends.length}
	<Input bind:value={search} placeholder="Search friends" aria-label="Search friends" />
	<ul class="max-h-56 overflow-y-auto rounded-md border border-border">
		{#each shown as { did, profile, name } (did)}
			<li class="flex items-center gap-3 px-3 py-2">
				<Avatar.Root class="h-8 w-8">
					{#if profile.avatar_url}<Avatar.Image src={proxied(profile.avatar_url)} alt="" />{/if}
					<Avatar.Fallback class="text-xs">{name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
				</Avatar.Root>
				<span class="min-w-0 flex-1 truncate text-sm">{name}</span>
				{@render action(did, name)}
			</li>
		{:else}
			<li class="px-3 py-4 text-sm text-muted-foreground">No friends match.</li>
		{/each}
	</ul>
{:else}
	<p class="text-sm text-muted-foreground">{empty}</p>
{/if}
