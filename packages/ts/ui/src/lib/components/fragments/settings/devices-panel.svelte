<script lang="ts">
	import { Button } from '@slyng/ui/button';
	import {
		getDevices,
		removeDevice,
		type MyDevice,
		type WaitingDevice
	} from '@slyng/app-core/encryption/devices.svelte';
	import ConfirmDialog from '../confirm-dialog.svelte';
	import DeviceApproval from '../device-approval.svelte';
	import DeviceSetup from '../device-setup.svelte';
	import SignedInDevices from './signed-in-devices.svelte';

	const devices = getDevices();
	let removing = $state<MyDevice | null>(null);
	let reviewing = $state<WaitingDevice | null>(null);
</script>

<section class="mb-6 space-y-3 rounded-md border border-border p-4">
	<h2 class="text-sm font-medium">Devices that sign for you</h2>
	<p class="text-sm text-muted-foreground">
		Each signs what you write with its own key, so others can see that it came from you. The key
		works until you sign out there.
	</p>
	<SignedInDevices />
</section>

<section class="mb-6 space-y-3 rounded-md border border-border p-4">
	<h2 class="text-sm font-medium">Devices for encrypted messages</h2>
	<p class="text-sm text-muted-foreground">
		These can open your encrypted direct messages. The keys stay on the device, also after you sign
		out, so remove devices you no longer have.
	</p>

	<DeviceSetup />

	{#if devices.list.length}
		<ul class="divide-y divide-border" aria-label="Your devices">
			{#each devices.list as device (device.id)}
				<li class="flex items-center justify-between gap-3 py-2 text-sm">
					<div class="min-w-0">
						<p class="truncate">{device.name}</p>
						<p class="text-xs text-muted-foreground">
							{device.current
								? 'This device'
								: `Added ${new Date(device.added_at).toLocaleDateString()}`}
						</p>
					</div>
					{#if !device.current && devices.status === 'ready'}
						<Button
							size="sm"
							variant="outline"
							aria-label="Remove {device.name}"
							onclick={() => (removing = device)}
						>
							Remove
						</Button>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}

	{#if devices.status === 'ready' && devices.waiting.length}
		<h3 class="text-sm font-medium">Waiting for approval</h3>
		<ul class="divide-y divide-border" aria-label="Waiting for approval">
			{#each devices.waiting as device (device.id)}
				<li class="flex items-center justify-between gap-3 py-2 text-sm">
					<span class="truncate">{device.name}</span>
					<Button size="sm" variant="outline" onclick={() => (reviewing = device)}>Review</Button>
				</li>
			{/each}
		</ul>
	{/if}
</section>

{#if removing}
	{@const { id, name } = removing}
	<ConfirmDialog
		title="Remove {name}?"
		text="It can't open messages sent from now on. What it already received may still be on it."
		action="Remove"
		run={() => removeDevice(id)}
		onClose={() => (removing = null)}
	/>
{/if}
{#if reviewing}
	<DeviceApproval device={reviewing} onClose={() => (reviewing = null)} />
{/if}
