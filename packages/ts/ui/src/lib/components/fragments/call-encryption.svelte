<script lang="ts">
	import { Lock } from '@lucide/svelte';
	import { Button } from '@slyng/ui/button';
	import * as Dialog from '@slyng/ui/dialog';
	import { getCallSecurity } from '@slyng/app-core/voice/call-encryption.svelte';
	import { displayName, resolveProfile } from '@slyng/app-core/stores/profiles.svelte';

	const { compact = false }: { compact?: boolean } = $props();

	const security = getCallSecurity();
	let open = $state(false);
</script>

<Button
	variant="ghost"
	size="sm"
	class="h-7 gap-1.5 px-2 text-xs text-muted-foreground"
	aria-label="Call encryption"
	onclick={() => (open = true)}
>
	<Lock class="h-3.5 w-3.5" />
	{#if !compact}{security.settling ? 'Exchanging keys' : 'Encrypted'}{/if}
</Button>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>This call is end-to-end encrypted</Dialog.Title>
			<Dialog.Description>
				Sound, video and screen shares can only be opened by the people in the call, not by whoever
				runs the server.
			</Dialog.Description>
		</Dialog.Header>

		{#if security.code.length}
			<div class="space-y-3">
				<div
					class="grid grid-cols-3 gap-x-4 gap-y-2 rounded-lg border bg-muted px-4 py-3 text-center font-mono text-lg"
					data-testid="call-code"
				>
					{#each security.code as group, i (i)}<span>{group}</span>{/each}
				</div>
				<p class="text-sm text-muted-foreground">
					To be sure nobody is listening in between, read this code out to each other. It should be
					the same for everyone. It changes when somebody joins or leaves.
				</p>
			</div>
			<div class="space-y-1.5">
				<h3 class="text-sm font-medium">In the call with you</h3>
				<ul class="space-y-1 text-sm" aria-label="In the call with you">
					{#each security.members as member (member.did)}
						<li class="flex items-center justify-between gap-3">
							<span class="truncate">
								{displayName(resolveProfile(member.did, undefined), member.did)}
							</span>
							{#if !member.hasKey}
								<span class="shrink-0 text-xs text-muted-foreground">No key, can't hear you</span>
							{:else if !member.ready}
								<span class="shrink-0 text-xs text-muted-foreground">Exchanging keys</span>
							{/if}
						</li>
					{/each}
				</ul>
			</div>
		{:else}
			<p class="text-sm text-muted-foreground">
				Once somebody joins, you get a code here to compare with them.
			</p>
		{/if}
	</Dialog.Content>
</Dialog.Root>
