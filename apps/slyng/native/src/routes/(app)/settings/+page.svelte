<script lang="ts">
	import Page from '@slyng/ui/pages/user-settings.svelte';
	import { Button } from '@slyng/ui/button';
	import { checkForUpdates, getUpdates } from '$lib/desktop.svelte';

	const desktop = getUpdates();
</script>

{#snippet updates()}
	<div class="flex items-center justify-between gap-4">
		<div class="min-w-0">
			<p class="text-sm font-medium">Slyng {desktop.version}</p>
			<p class="text-xs text-muted-foreground" role="status">
				{#if desktop.next}
					Version {desktop.next} is available.
				{:else if desktop.checked}
					You have the latest version.
				{:else}
					Slyng looks for updates when it starts.
				{/if}
			</p>
		</div>
		<Button variant="outline" size="sm" disabled={desktop.checking} onclick={checkForUpdates}>
			{desktop.checking ? 'Checking…' : 'Check for updates'}
		</Button>
	</div>
{/snippet}

<Page updates={desktop.enabled ? updates : undefined} />
