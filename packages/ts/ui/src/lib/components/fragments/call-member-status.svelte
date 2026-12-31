<script lang="ts">
	import { MicOff, HeadphoneOff } from '@lucide/svelte';
	import type { ChannelUser } from '@slyng/app-core/voice/voice-state.svelte';

	const {
		user,
		class: tone = 'text-destructive'
	}: {
		user: Pick<ChannelUser, 'self_mute' | 'self_deaf' | 'server_mute' | 'server_deaf'>;
		class?: string;
	} = $props();
</script>

<!-- By a moderator is the stronger red, and says so. -->
{#if user.server_mute}
	<span role="img" aria-label="Muted by a moderator" title="Muted by a moderator">
		<MicOff class="h-3 w-3 shrink-0 {tone}" />
	</span>
{:else if user.self_mute}
	<MicOff class="h-3 w-3 shrink-0 opacity-60 {tone}" />
{/if}
{#if user.server_deaf}
	<span role="img" aria-label="Deafened by a moderator" title="Deafened by a moderator">
		<HeadphoneOff class="h-3 w-3 shrink-0 {tone}" />
	</span>
{:else if user.self_deaf}
	<HeadphoneOff class="h-3 w-3 shrink-0 opacity-60 {tone}" />
{/if}
