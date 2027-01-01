<script lang="ts">
	import { ShieldAlert } from '@lucide/svelte';
	import { Button } from '@slyng/ui/button';
	import { toast } from 'svelte-sonner';
	import {
		acceptChange,
		type ConversationSecurity
	} from '@slyng/app-core/encryption/conversation-security.svelte';
	import { getDevices } from '@slyng/app-core/encryption/devices.svelte';
	import DeviceSetup from './device-setup.svelte';
	import SecurityCode from './security-code.svelte';

	/** What stands between this person and an encrypted conversation, if anything. */
	const {
		channelId,
		name,
		security
	}: { channelId: string; name: string; security: ConversationSecurity } = $props();

	const devices = getDevices();
	let busy = $state(false);

	async function accept() {
		busy = true;
		try {
			await acceptChange(channelId);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't accept the new code");
		}
		busy = false;
	}
</script>

{#if devices.status !== 'ready' && devices.status !== 'loading'}
	<div class="border-b border-border bg-muted/40 px-4 py-3">
		<div class="max-w-md"><DeviceSetup /></div>
	</div>
{:else if security.changed}
	<div class="border-b border-amber-500/30 bg-amber-500/10 px-4 py-3" role="alert">
		<div class="max-w-md space-y-3 text-sm">
			<p class="flex items-center gap-2 font-medium">
				<ShieldAlert class="h-4 w-4 shrink-0" />
				{name}'s security code changed
			</p>
			<p>
				They started over with a new device, or somebody is pretending to be them. Ask them some other
				way, and compare the new code.
			</p>
			<SecurityCode code={security.code} data-testid="new-code" />
			<Button size="sm" disabled={busy} onclick={accept}>Accept the new code</Button>
		</div>
	</div>
{:else if devices.status === 'ready' && !security.peerReady}
	<div class="border-b border-border bg-muted/40 px-4 py-3">
		<p class="max-w-md text-sm">
			Encrypted messages have stronger keys now, and {name} doesn't have theirs yet. You can write
			again once {name} opens an up-to-date Slyng. Older messages stay readable.
		</p>
	</div>
{/if}
