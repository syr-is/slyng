<script lang="ts">
	import { Button } from '@slyng/ui/button';
	import * as Dialog from '@slyng/ui/dialog';
	import { toast } from 'svelte-sonner';
	import { approveDevice } from '@slyng/app-core/encryption/conversation-security.svelte';
	import { refuseDevice, type WaitingDevice } from '@slyng/app-core/encryption/devices.svelte';
	import SecurityCode from './security-code.svelte';

	const { device, onClose }: { device: WaitingDevice; onClose: () => void } = $props();
	let busy = $state(false);

	async function answer(give: (device: WaitingDevice) => Promise<void>) {
		busy = true;
		try {
			await give(device);
			onClose();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Something went wrong');
		}
		busy = false;
	}
</script>

<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>Approve a new device?</Dialog.Title>
			<Dialog.Description>
				{device.name} wants to read your encrypted messages. Approve it only if you have it in front of
				you and it shows this code.
			</Dialog.Description>
		</Dialog.Header>
		<SecurityCode code={device.code} data-testid="approval-code" />
		<Dialog.Footer>
			<Button variant="outline" disabled={busy} onclick={() => answer(refuseDevice)}>Refuse</Button>
			<Button disabled={busy} onclick={() => answer(approveDevice)}>The codes match, approve</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
