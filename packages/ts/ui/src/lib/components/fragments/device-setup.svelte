<script lang="ts">
	import { Button } from '@slyng/ui/button';
	import { toast } from 'svelte-sonner';
	import {
		askForApproval,
		confirmApproval,
		getDevices,
		resetDevices
	} from '@slyng/app-core/encryption/devices.svelte';
	import ConfirmDialog from './confirm-dialog.svelte';
	import SecurityCode from './security-code.svelte';

	/** What this device still needs before it can open encrypted messages. */
	const devices = getDevices();
	let busy = $state(false);
	let resetting = $state(false);

	async function run(step: () => Promise<void>) {
		busy = true;
		try {
			await step();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Something went wrong');
		}
		busy = false;
	}
</script>

{#if devices.status === 'unsupported'}
	<p class="text-sm text-muted-foreground">
		This browser can't keep the keys that encrypted messages need. Private windows often can't.
	</p>
{:else if devices.status !== 'loading' && devices.status !== 'ready'}
	<div class="space-y-3 text-sm">
		{#if devices.status === 'new'}
			<p>To read encrypted messages here, approve this device on one you already use.</p>
		{:else if devices.status === 'waiting'}
			<p>
				Open Slyng on a device you already use and approve this one. It should show this code:
			</p>
			<SecurityCode code={devices.code} data-testid="device-code" />
		{:else}
			<p>This device was approved. Did the other one show this code?</p>
			<SecurityCode code={devices.code} data-testid="device-code" />
			<p class="text-muted-foreground">
				If it was different, somebody else approved it. Don't go on.
			</p>
		{/if}
		<div class="flex flex-wrap gap-2">
			{#if devices.status === 'new'}
				<Button size="sm" disabled={busy} onclick={() => run(askForApproval)}>
					Ask my other devices
				</Button>
			{:else if devices.status === 'confirm'}
				<Button size="sm" disabled={busy} onclick={() => run(confirmApproval)}>
					Yes, the same code
				</Button>
			{/if}
			<Button size="sm" variant="outline" onclick={() => (resetting = true)}>
				I can't use another device
			</Button>
		</div>
	</div>
{/if}

{#if resetting}
	<ConfirmDialog
		title="Start over with this device?"
		text="Your encrypted messages so far can't be opened again, here or on your other devices. People you write with are told that your security code changed."
		action="Start over"
		run={resetDevices}
		onClose={() => (resetting = false)}
	/>
{/if}
