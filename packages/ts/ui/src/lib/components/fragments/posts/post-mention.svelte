<script lang="ts">
	// Someone mentioned in a post, with the name they have now.
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import { currentId } from '@slyng/app-core/stores/former-ids.svelte';
	import { displayName, resolveProfile } from '@slyng/app-core/stores/profiles.svelte';
	import ProfileHoverCard from '../profile-hover-card.svelte';
	import SafeLink from '../safe-link.svelte';
	import { homeOf } from './people';

	const { did: written, label, href }: { did: string; label: string; href: string } = $props();

	const auth = getAuth();
	const did = $derived(auth.identity ? currentId(written) : written);
	let site = $state<string | null>(null);
	$effect(() => {
		const asked = did;
		void homeOf(asked).then((url) => {
			if (asked === did) site = url;
		});
	});
	const profile = $derived(site ? resolveProfile(did, site) : null);
	const name = $derived(
		profile && !profile.loading && !profile.gone && (profile.display_name || profile.username)
			? `@${displayName(profile, did)}`
			: label
	);
	const look = $derived(
		did === auth.identity?.did
			? 'rounded px-0.5 font-medium bg-amber-400/20 text-amber-700 dark:text-amber-300'
			: 'rounded px-0.5 font-medium bg-primary/10 text-primary'
	);
</script>

{#if site}
	<ProfileHoverCard {did} instanceUrl={site}><span class={look}>{name}</span></ProfileHoverCard>
{:else}
	<SafeLink {href} class={look}>{name}</SafeLink>
{/if}
