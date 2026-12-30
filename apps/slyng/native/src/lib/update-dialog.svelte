<script lang="ts">
	import * as Dialog from '@slyng/ui/dialog';
	import { Button } from '@slyng/ui/button';
	import { Progress } from '@slyng/ui/progress';
	import { getVoiceState } from '@slyng/app-core/voice/voice-state.svelte';
	import { dismissUpdate, getUpdates, installUpdate } from './desktop.svelte';

	const updates = getUpdates();
	const voice = getVoiceState();
</script>

<Dialog.Root open={updates.asking} onOpenChange={(open) => !open && dismissUpdate()}>
	<Dialog.Content class="sm:max-w-md" showCloseButton={false}>
		<Dialog.Header>
			<Dialog.Title>Slyng {updates.next} is available</Dialog.Title>
			<Dialog.Description>
				You have {updates.version}. Slyng restarts to finish the update.
				{#if voice.inVoice}
					That ends the call you're in.
				{/if}
			</Dialog.Description>
		</Dialog.Header>
		{#if updates.installing}
			<div class="space-y-2" role="status">
				<Progress value={updates.progress ?? 0} />
				<p class="text-xs text-muted-foreground">
					{#if updates.progress === null}
						Downloading…
					{:else if updates.progress < 100}
						Downloading… {updates.progress}%
					{:else}
						Installing…
					{/if}
				</p>
			</div>
		{:else}
			<Dialog.Footer class="flex-col gap-2 sm:flex-row">
				<Button variant="outline" onclick={dismissUpdate}>Later</Button>
				<Button onclick={installUpdate}>Update and restart</Button>
			</Dialog.Footer>
		{/if}
	</Dialog.Content>
</Dialog.Root>
