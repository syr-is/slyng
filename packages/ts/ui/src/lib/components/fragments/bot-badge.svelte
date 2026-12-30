<script lang="ts">
	import type { Profile } from '@slyng/app-core/stores/profiles.svelte';

	/** Marks whatever isn't a person. Shows nothing for people. */
	const { profile }: { profile: Profile | undefined } = $props();
</script>

{#if profile?.automated}
	<span
		class="inline-block shrink-0 rounded bg-primary/10 px-1 py-px text-[10px] leading-4 font-semibold text-primary no-underline"
	>
		{profile.automated === 'bot' ? 'Bot' : 'Webhook'}
	</span>
{/if}
