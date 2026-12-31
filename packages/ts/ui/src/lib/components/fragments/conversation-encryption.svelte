<script lang="ts">
	import { Lock, LockOpen } from '@lucide/svelte';
	import { Button } from '@slyng/ui/button';
	import * as Dialog from '@slyng/ui/dialog';
	import { toast } from 'svelte-sonner';
	import {
		turnOnEncryption,
		type ConversationSecurity
	} from '@slyng/app-core/encryption/conversation-security.svelte';
	import { getDevices } from '@slyng/app-core/encryption/devices.svelte';
	import DeviceSetup from './device-setup.svelte';
	import SecurityCode from './security-code.svelte';

	const {
		channelId,
		name,
		security,
		blocker
	}: {
		channelId: string;
		name: string;
		security: ConversationSecurity;
		/** Why it can't be turned on here, if it can't. */
		blocker?: string;
	} = $props();

	const devices = getDevices();
	let open = $state(false);
	let busy = $state(false);

	async function turnOn() {
		busy = true;
		try {
			await turnOnEncryption(channelId);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't turn on encryption");
		}
		busy = false;
	}
</script>

<Button
	variant="ghost"
	size="sm"
	class="shrink-0 gap-1.5 px-2 text-xs text-muted-foreground"
	aria-label={security.encrypted ? 'Encrypted' : 'Not encrypted'}
	onclick={() => (open = true)}
>
	{#if security.encrypted}
		<Lock class="h-4 w-4" /><span class="hidden sm:inline">Encrypted</span>
	{:else}
		<LockOpen class="h-4 w-4" /><span class="hidden sm:inline">Not encrypted</span>
	{/if}
</Button>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-md">
		{#if security.encrypted}
			<Dialog.Header>
				<Dialog.Title>This conversation is end-to-end encrypted</Dialog.Title>
				<Dialog.Description>
					Only you and {name} can read messages and open files here, not whoever runs the server. The
					server still sees who writes when, and reactions.
				</Dialog.Description>
			</Dialog.Header>
			<DeviceSetup />
			{#if devices.status === 'ready' && security.code.length}
				<SecurityCode code={security.code} data-testid="conversation-code" />
				<p class="text-sm text-muted-foreground">
					To be sure nobody sits in between, compare this code with {name} in person or on a call. It
					should be the same for both of you.
				</p>
			{/if}
		{:else if blocker}
			<Dialog.Header>
				<Dialog.Title>Not encrypted</Dialog.Title>
				<Dialog.Description>{blocker}</Dialog.Description>
			</Dialog.Header>
		{:else}
			<Dialog.Header>
				<Dialog.Title>Turn on encryption?</Dialog.Title>
				<Dialog.Description>
					New messages and files can then only be opened by you and {name}, not by whoever runs the
					server.
				</Dialog.Description>
			</Dialog.Header>
			<ul class="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
				<li>You can't turn it off again.</li>
				<li>Messages you already sent stay as they are.</li>
				<li>Each new device has to be approved on one you already use.</li>
				<li>There are no link previews or GIF search.</li>
			</ul>
			{#if !security.peerReady}
				<p class="text-sm">
					{name} has no device for encrypted messages yet. They get one the next time they open Slyng,
					if it's up to date.
				</p>
			{:else if devices.status === 'waiting' || devices.status === 'confirm' || devices.status === 'unsupported'}
				<DeviceSetup />
			{:else}
				<Dialog.Footer>
					<Button variant="outline" onclick={() => (open = false)}>Cancel</Button>
					<Button disabled={busy || devices.status === 'loading'} onclick={turnOn}>
						Turn on encryption
					</Button>
				</Dialog.Footer>
			{/if}
		{/if}
	</Dialog.Content>
</Dialog.Root>
