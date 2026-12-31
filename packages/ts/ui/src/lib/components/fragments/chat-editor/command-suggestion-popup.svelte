<script lang="ts">
	import * as Avatar from '@slyng/ui/avatar';
	import { botProfile } from '@slyng/app-core/stores/interactions.svelte';
	import { displayName } from '@slyng/app-core/stores/profiles.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import type { CommandSuggestion } from './command-suggestion.svelte.js';

	const { suggestion }: { suggestion: CommandSuggestion } = $props();

	const groups = $derived.by(() => {
		const out: { did: string; items: { index: number; name: string; description: string }[] }[] =
			[];
		suggestion.items.forEach(({ entry }, index) => {
			if (out.at(-1)?.did !== entry.bot_did) out.push({ did: entry.bot_did, items: [] });
			out.at(-1)!.items.push({ index, name: entry.name, description: entry.description });
		});
		return out;
	});

	let list = $state<HTMLDivElement>();
	$effect(() => {
		const id = suggestion.activeId;
		if (id) list?.querySelector(`#${CSS.escape(id)}`)?.scrollIntoView({ block: 'nearest' });
	});
</script>

<p class="sr-only" role="status">
	{#if suggestion.items.length}
		{suggestion.items.length}
		{suggestion.items.length === 1 ? 'command' : 'commands'}. Arrow keys to choose, Enter to use.
	{/if}
</p>
{#if groups.length}
	<div
		bind:this={list}
		id={suggestion.id}
		role="listbox"
		aria-label="Commands"
		class="absolute inset-x-2 bottom-full z-50 mb-1 max-h-[min(20rem,40dvh)] overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md sm:inset-x-4"
	>
		{#each groups as group (group.did)}
			{@const profile = botProfile(group.did)}
			{@const name = displayName(profile, group.did)}
			<div role="group" aria-label={name}>
				<div
					class="flex items-center gap-2 px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground"
					aria-hidden="true"
				>
					<Avatar.Root class="h-5 w-5 shrink-0">
						{#if profile.avatar_url}
							<Avatar.Image src={proxied(profile.avatar_url)} alt="" />
						{/if}
						<Avatar.Fallback class="text-[9px]">{name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
					</Avatar.Root>
					<span class="truncate">{name}</span>
				</div>
				{#each group.items as item (item.index)}
					{@const active = item.index === suggestion.index}
					<!-- The editor keeps the focus and handles the keys. -->
					<button
						type="button"
						role="option"
						tabindex="-1"
						id={suggestion.optionId(item.index)}
						aria-selected={active}
						class="flex min-h-11 w-full flex-col justify-center rounded px-2 py-1 text-left sm:min-h-9 sm:flex-row sm:items-center sm:justify-start sm:gap-3 {active
							? 'bg-accent text-accent-foreground'
							: ''}"
						onmousedown={(e) => e.preventDefault()}
						onclick={() => suggestion.pick(suggestion.items[item.index])}
						onmousemove={() => suggestion.highlight(item.index)}
					>
						<span class="max-w-full shrink-0 truncate text-sm font-medium">/{item.name}</span>
						<span class="max-w-full min-w-0 truncate text-xs text-muted-foreground">
							{item.description}
						</span>
					</button>
				{/each}
			</div>
		{/each}
	</div>
{/if}
