<script lang="ts">
	import * as Avatar from '@slyng/ui/avatar';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import { Users } from '@lucide/svelte';

	const { iconUrl, class: className = '' }: { iconUrl?: string | null; class?: string } = $props();
</script>

<Avatar.Root class={className}>
	{#if iconUrl}<Avatar.Image src={proxied(iconUrl)} alt="" />{/if}
	<Avatar.Fallback><Users class="h-1/2 w-1/2" /></Avatar.Fallback>
</Avatar.Root>
