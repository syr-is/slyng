<script lang="ts">
	import { Button } from '@slyng/ui/button';
	import { endDevice, watchSigningDevices } from '@slyng/app-core/signing/signatures.svelte';
	import type { SigningDevice } from '@slyng/types';
	import ConfirmDialog from '../confirm-dialog.svelte';

	const devices = watchSigningDevices();
	let ending = $state<SigningDevice | null>(null);

	const day = (at: string) => new Date(at).toLocaleDateString(undefined, { dateStyle: 'medium' });
</script>

{#if devices.list?.length}
	<ul class="divide-y divide-border" aria-label="Devices that sign for you">
		{#each devices.list as device (device.grant_id)}
			<li class="flex items-center justify-between gap-3 py-2 text-sm">
				<div class="min-w-0">
					<p class="truncate">{device.name}</p>
					<p class="text-xs text-muted-foreground">
						{device.current ? 'This device' : `Signed in on ${day(device.created_at)}`}
						{#if device.last_used_at}· Last signed on {day(device.last_used_at)}{/if}
					</p>
				</div>
				{#if !device.current}
					<Button
						size="sm"
						variant="outline"
						class="tap:h-11"
						aria-label="End {device.name}"
						onclick={() => (ending = device)}
					>
						End
					</Button>
				{/if}
			</li>
		{/each}
	</ul>
{:else}
	<p class="text-sm text-muted-foreground">
		{#if devices.failed}Couldn't load them. Try again later.
		{:else if devices.list}None. The site signs for you instead.
		{:else}Loading…{/if}
	</p>
{/if}

{#if ending}
	{@const { grant_id, name } = ending}
	<ConfirmDialog
		title="End {name}?"
		text="It is signed out right away. What it signed before stays valid."
		action="End"
		run={() => endDevice(grant_id)}
		onClose={() => (ending = null)}
	/>
{/if}
