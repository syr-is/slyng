<script lang="ts">
	import { Video } from '@lucide/svelte';
	import * as Avatar from '@slyng/ui/avatar';
	import { resolveProfile, displayName } from '@slyng/app-core/stores/profiles.svelte';
	import { getMembers } from '@slyng/app-core/stores/members.svelte';
	import { getChannelUsersFor } from '@slyng/app-core/voice/voice-state.svelte';
	import { isSpeaking } from '@slyng/app-core/voice/livekit-engine';
	import CallMemberMenu from './call-member-menu.svelte';
	import CallMemberStatus from './call-member-status.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';

	const { channelId }: { channelId: string } = $props();

	const memberStore = getMembers();
	const users = $derived(getChannelUsersFor(channelId));

	function instanceFor(userId: string): string | undefined {
		return memberStore.list.find((m) => m.user_id === userId)?.syr_instance_url;
	}
</script>

{#if users.length > 0}
	<div class="ml-4 space-y-0.5 py-0.5" data-voice-channel-users>
		{#each users as user (user.user_id)}
			{@const profile = resolveProfile(user.user_id, instanceFor(user.user_id))}
			{@const name = displayName(profile, user.user_id)}
			{@const speaking = isSpeaking(user.user_id)}
			<div class="flex items-center gap-1.5 rounded px-1.5 py-0.5">
				<Avatar.Root class="h-5 w-5 transition-shadow {speaking ? 'ring-2 ring-green-500' : ''}">
					{#if profile.avatar_url}
						<Avatar.Image src={proxied(profile.avatar_url)} alt={name} />
					{/if}
					<Avatar.Fallback class="text-[9px]">
						{name.slice(0, 2).toUpperCase()}
					</Avatar.Fallback>
				</Avatar.Root>
				<span class="flex-1 truncate text-xs text-sidebar-foreground/70">
					{name}
				</span>
				{#if user.has_screen}
					<span
						class="shrink-0 rounded bg-destructive px-1 py-px text-[8px] font-bold uppercase leading-none text-destructive-foreground"
						>Live</span
					>
				{:else if user.has_camera}
					<Video class="h-3 w-3 shrink-0 text-green-500" />
				{/if}
				<CallMemberStatus {user} />
				<CallMemberMenu {channelId} userId={user.user_id} {name} />
			</div>
		{/each}
	</div>
{/if}
