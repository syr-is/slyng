<script lang="ts">
	import { MoreVertical, Mic, MicOff, Headphones, HeadphoneOff } from '@lucide/svelte';
	import * as DropdownMenu from '@slyng/ui/dropdown-menu';
	import { toast } from 'svelte-sonner';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import { getMembers } from '@slyng/app-core/stores/members.svelte';
	import { getPerms } from '@slyng/app-core/stores/perms.svelte';
	import { getRoles } from '@slyng/app-core/stores/roles.svelte';
	import { getServerState } from '@slyng/app-core/stores/servers.svelte';
	import { setVoiceLimit } from '@slyng/app-core/signing/actions';

	const {
		channelId,
		userId,
		name,
		class: className = ''
	}: { channelId: string; userId: string; name: string; class?: string } = $props();

	const auth = getAuth();
	const memberStore = getMembers();
	const perms = getPerms();
	const roles = getRoles();
	const serverState = getServerState();

	// Nobody in here for a call in a direct message, or of another server.
	const member = $derived(
		serverState.channels.some((c) => c.id === channelId)
			? memberStore.list.find((m) => m.user_id === userId)
			: undefined
	);
	const manageable = $derived(
		!!member &&
			userId !== auth.identity?.did &&
			userId !== serverState.activeServerOwnerId &&
			perms.canManageMember(member, roles.list)
	);

	async function set(limit: 'mute' | 'deafen', on: boolean) {
		try {
			await setVoiceLimit(serverState.activeServerId ?? '', userId, limit, on);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'That did not work');
		}
	}
</script>

{#if manageable && (perms.canMute || perms.canDeafen)}
	<DropdownMenu.Root>
		<DropdownMenu.Trigger
			aria-label="Moderate {name}"
			class="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground tap:h-11 tap:w-11 {className}"
		>
			<MoreVertical class="h-4 w-4" />
		</DropdownMenu.Trigger>
		<DropdownMenu.Content align="end" class="w-56">
			{#if perms.canMute}
				<DropdownMenu.Item onclick={() => set('mute', !member?.voice_muted)}>
					{#if member?.voice_muted}
						<Mic class="mr-2 h-4 w-4" /> Let them speak
					{:else}
						<MicOff class="mr-2 h-4 w-4" /> Mute for everyone
					{/if}
				</DropdownMenu.Item>
			{/if}
			{#if perms.canDeafen}
				<DropdownMenu.Item onclick={() => set('deafen', !member?.voice_deafened)}>
					{#if member?.voice_deafened}
						<Headphones class="mr-2 h-4 w-4" /> Let them hear others
					{:else}
						<HeadphoneOff class="mr-2 h-4 w-4" /> Deafen
					{/if}
				</DropdownMenu.Item>
			{/if}
		</DropdownMenu.Content>
	</DropdownMenu.Root>
{/if}
