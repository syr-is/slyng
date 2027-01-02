<script lang="ts">
	import * as Avatar from '@slyng/ui/avatar';
	import { displayName, resolveProfile } from '@slyng/app-core/stores/profiles.svelte';
	import { hasCloseFriendStory } from '@slyng/app-core/stores/stories.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';

	/** Someone with active stories. Green if one of them is only for their close friends. */
	const {
		did,
		instanceUrl,
		onOpen
	}: {
		did: string;
		instanceUrl?: string;
		onOpen: () => void;
	} = $props();

	const profile = $derived(resolveProfile(did, instanceUrl));
	const name = $derived(displayName(profile, did));
	const close = $derived(hasCloseFriendStory(did));
</script>

<button
	type="button"
	onclick={onOpen}
	class="flex w-[4.5rem] shrink-0 flex-col items-center gap-1 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
	aria-label={close ? `${name}'s story for close friends` : `${name}'s story`}
>
	<span
		class="rounded-full p-[3px] {close
			? 'bg-green-500'
			: 'bg-gradient-to-tr from-pink-500 via-orange-400 to-yellow-400'}"
	>
		<Avatar.Root class="h-14 w-14 border-2 border-background">
			{#if profile.avatar_url}
				<Avatar.Image src={proxied(profile.avatar_url)} alt="" />
			{/if}
			<Avatar.Fallback class="text-sm">{name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
		</Avatar.Root>
	</span>
	<span class="w-full truncate text-center text-[11px] text-muted-foreground">{name}</span>
</button>
