<script lang="ts">
	// Who has seen a secret. Only for bots of a team, as otherwise there is nobody else.
	import type { BotView, MadeBy } from '@slyng/types';

	const { bot, of }: { bot: BotView; of: MadeBy } = $props();
</script>

{#if of.made_by && (bot.team || of.replace_now)}
	<p class="text-xs text-muted-foreground">Made by {of.made_by.name}</p>
{/if}
{#if of.replace_now}
	<p class="mt-1 text-xs text-destructive">
		Replace it now. {of.made_by?.name} doesn't manage this bot anymore, and may still have it.
	</p>
{/if}
