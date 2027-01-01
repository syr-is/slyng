<script lang="ts">
	import { botName } from '@slyng/app-core/stores/integrations.svelte';

	/** Goes next to a name when a bot did it for that person. The site says so, not the bot. */
	const { bot }: { bot: string | null | undefined } = $props();
</script>

{#if bot}
	{@const name = botName(bot)}
	<span
		class="min-w-0 truncate text-xs font-normal text-muted-foreground"
		title="{name} did this for them"
		data-testid="through-bot">through {name}</span
	>
{/if}
