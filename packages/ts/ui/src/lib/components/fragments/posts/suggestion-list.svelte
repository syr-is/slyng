<script lang="ts">
	// People or hashtags to choose from while writing. Whoever shows it handles the keys.
	import * as Avatar from '@slyng/ui/avatar';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import { Hash } from '@lucide/svelte';
	import type { Suggestion } from './people';

	const {
		id,
		items,
		index,
		onPick,
		onPoint
	}: {
		/** The options are `{id}-0` and so on. */
		id: string;
		items: Suggestion[];
		index: number;
		onPick: (item: Suggestion) => void;
		onPoint?: (index: number) => void;
	} = $props();
</script>

<ul
	{id}
	role="listbox"
	aria-label="Suggestions"
	class="max-h-64 overflow-y-auto rounded-xl border bg-popover p-1 text-popover-foreground shadow-md"
>
	{#each items as item, i (item.key)}
		<!-- svelte-ignore a11y_click_events_have_key_events -->
		<li
			id="{id}-{i}"
			role="option"
			aria-selected={i === index}
			class="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm tap:min-h-11 {i ===
			index
				? 'bg-accent text-accent-foreground'
				: ''}"
			onpointerdown={(e) => e.preventDefault()}
			onmousedown={(e) => e.preventDefault()}
			onclick={() => onPick(item)}
			onpointerenter={() => onPoint?.(i)}
		>
			{#if item.kind === 'person'}
				<Avatar.Root class="size-6 shrink-0">
					{#if item.avatar}<Avatar.Image src={proxied(item.avatar)} alt="" />{/if}
					<Avatar.Fallback class="text-[10px]">{item.name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
				</Avatar.Root>
				<span class="truncate font-medium">{item.name}</span>
				<span class="truncate text-xs text-muted-foreground">{item.handle}</span>
			{:else}
				<Hash class="size-4 shrink-0 text-muted-foreground" />
				<span class="truncate">{item.tag}</span>
			{/if}
		</li>
	{/each}
</ul>
