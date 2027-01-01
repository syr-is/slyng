<script lang="ts">
	// Where a bot's request leads. Outside the app's own layout, like an invite,
	// so that signing in comes back here.
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { Button } from '@slyng/ui/button';
	import { isSameOrigin } from '@slyng/app-core/host';
	import { checkAuth } from '@slyng/app-core/stores/auth.svelte';
	import {
		allowPermission,
		getPermissionAsk,
		refusePermission
	} from '@slyng/app-core/stores/integrations.svelte';
	import type { PermissionAnswer, PermissionAnswered, PermissionAsk } from '@slyng/types';
	import { onMount } from 'svelte';
	import PermissionScreen from '../fragments/permissions/permission-screen.svelte';
	import SafeLink from '../fragments/safe-link.svelte';

	const id = $derived(page.params.id ?? '');
	let ask = $state<PermissionAsk | null>(null);
	let failure = $state<string | null>(null);
	let done = $state<{ allowed: boolean; back: string | null } | null>(null);

	onMount(async () => {
		if (!(await checkAuth())) {
			const back = encodeURIComponent(page.url.pathname);
			await goto(`/login?redirect=${back}`, { replaceState: true });
			return;
		}
		try {
			ask = await getPermissionAsk(id);
		} catch (err) {
			failure = err instanceof Error ? err.message : "Couldn't load the request";
		}
	});

	function finish(allowed: boolean, { return_to }: PermissionAnswered) {
		done = { allowed, back: return_to };
		// The app can't turn into a website, so there it is a link.
		if (return_to && isSameOrigin()) window.location.replace(return_to);
	}
	const allow = async (answer: PermissionAnswer) => finish(true, await allowPermission(id, answer));
	const refuse = async () => finish(false, await refusePermission(id));
</script>

<svelte:head><title>A bot asks · Slyng</title></svelte:head>

<div class="h-dvh min-h-0 flex-1 overflow-y-auto bg-background">
	<main class="mx-auto flex min-h-full max-w-md flex-col justify-center gap-6 p-4 py-8">
		{#if failure}
			<p class="text-center text-sm">{failure}</p>
			<Button variant="outline" class="h-11" href="/channels/@me">Go to Slyng</Button>
		{:else if !ask}
			<p class="text-center text-sm text-muted-foreground">Loading…</p>
		{:else if done}
			<p class="text-center text-sm break-words" role="status">
				{#if !done.allowed}{ask.name} gets nothing.
				{:else if ask.abilities.length}{ask.name} can now do what you chose.
				{:else}{ask.name} knows you now.{/if}
			</p>
			{#if done.back}
				<p class="text-center text-sm"><SafeLink href={done.back}>Back to {ask.name}</SafeLink></p>
			{/if}
			<Button variant="outline" class="h-11" href="/channels/@me">Go to Slyng</Button>
		{:else}
			<PermissionScreen {ask} onAllow={allow} onRefuse={refuse} />
		{/if}
	</main>
</div>
