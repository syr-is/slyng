<script lang="ts">
	// One person or bot in a list, with whatever can be done on the right.
	import * as Avatar from '@slyng/ui/avatar';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import type { Snippet } from 'svelte';

	const {
		name,
		picture,
		hint,
		children
	}: { name: string; picture: string | null; hint: string; children?: Snippet } = $props();
</script>

<li class="flex flex-wrap items-center gap-3 p-3">
	<Avatar.Root class="h-9 w-9 shrink-0">
		{#if picture}<Avatar.Image src={proxied(picture)} alt="" />{/if}
		<Avatar.Fallback class="text-xs">{name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
	</Avatar.Root>
	<div class="min-w-32 flex-1">
		<p class="truncate text-sm font-medium">{name}</p>
		<p class="text-xs break-words text-muted-foreground">{hint}</p>
	</div>
	{#if children}<div class="ml-auto flex gap-2">{@render children()}</div>{/if}
</li>
