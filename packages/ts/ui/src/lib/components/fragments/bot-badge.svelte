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
	{#if profile.sandbox}
		<span
			class="inline-block max-w-40 min-w-0 shrink-[2] truncate rounded bg-muted px-1 py-px align-bottom text-[10px] leading-4 font-semibold text-muted-foreground no-underline"
		>
			Sandbox: {profile.sandbox}
		</span>
	{/if}
{/if}
