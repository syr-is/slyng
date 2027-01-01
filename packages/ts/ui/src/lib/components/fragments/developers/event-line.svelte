<script lang="ts">
	import { formatAgo } from '@slyng/app-core/utils/date';
	import type { BotEvent } from '@slyng/types';
	import { eventText } from './roles';

	const { event }: { event: BotEvent } = $props();
</script>

<p class="text-sm break-words">
	<span class="font-medium">{event.by.name}</span>
	{eventText(event.action)}
	{#if event.about}<span class="font-medium">{event.about}</span>{/if}
</p>
<p class="text-xs break-words text-muted-foreground">
	{formatAgo(event.at)}{event.details ? ` · ${event.details}` : ''}
</p>
