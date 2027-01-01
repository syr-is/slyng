<script lang="ts">
	// Where a website sends people who sign in with Slyng. Outside the app's own
	// layout, like an install link. The server decides everything; this only asks.
	// https://docs.slyng.gg/specs/sign-in-with-slyng
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { Button } from '@slyng/ui/button';
	import { checkAuth, getAuth } from '@slyng/app-core/stores/auth.svelte';
	import {
		displayName,
		federatedHandle,
		resolveProfile
	} from '@slyng/app-core/stores/profiles.svelte';
	import { answerSignIn, signInStep } from '@slyng/app-core/stores/sign-in';
	import type { PermissionAnswer, SignInStep } from '@slyng/types';
	import { onMount } from 'svelte';
	import PermissionScreen from '../fragments/permissions/permission-screen.svelte';

	let asked = $state<Extract<SignInStep, { step: 'ask' }> | null>(null);
	let failure = $state<string | null>(null);
	/** As it was when they came. Signing in on the way adds something of its own. */
	let query = '';

	const auth = getAuth();
	const me = $derived(
		asked && resolveProfile(asked.did, auth.identity?.syr_instance_url ?? undefined)
	);
	const nowhere = $derived(asked?.ask.identity === 'server' && !asked.ask.servers.length);

	onMount(async () => {
		const params = new URLSearchParams(page.url.search);
		params.delete('slyng_bridge');
		query = params.toString();
		try {
			await follow(await signInStep(query, !!(await checkAuth())));
		} catch (err) {
			failure = err instanceof Error ? err.message : "Couldn't load this page";
		}
	});

	async function follow(next: SignInStep) {
		if (next.step === 'ask') asked = next;
		else if (next.step === 'login') {
			await goto(`/login?redirect=${encodeURIComponent(`/sign-in?${query}`)}`, {
				replaceState: true
			});
		} else {
			asked = null;
			window.location.replace(next.url);
		}
	}

	async function answer(given: PermissionAnswer | null) {
		if (!asked) return;
		await follow(
			await answerSignIn({
				query,
				did: asked.did,
				answer: given && { servers: given.servers, days: given.days }
			})
		);
	}

	async function back() {
		try {
			await answer(null);
		} catch (err) {
			failure = err instanceof Error ? err.message : "That didn't work";
		}
	}
</script>

<svelte:head><title>Sign in with Slyng</title></svelte:head>

<div class="h-dvh min-h-0 flex-1 overflow-y-auto bg-background">
	<main class="mx-auto flex min-h-full max-w-md flex-col justify-center gap-6 p-4 py-8">
		{#if failure}
			<h1 class="text-center text-xl font-semibold">This sign-in doesn't work</h1>
			<p class="text-center text-sm break-words">{failure}</p>
			<Button variant="outline" class="h-11" href="/channels/@me">Go to Slyng</Button>
		{:else if !asked}
			<p class="text-center text-sm text-muted-foreground">Loading…</p>
		{:else if nowhere}
			<p class="text-center text-sm break-words">
				{asked.ask.name} wants to know you as a member of a server, but you aren't in one where its bot
				is too.
			</p>
			<Button variant="outline" class="h-11" onclick={back}>Back to the website</Button>
		{:else}
			<PermissionScreen ask={asked.ask} onAllow={answer} onRefuse={() => answer(null)} />
			<p class="text-center text-xs break-words text-muted-foreground">
				You use Slyng as {displayName(me ?? undefined, asked.did)} ({federatedHandle(
					me ?? undefined,
					asked.did
				)}).
			</p>
		{/if}
	</main>
</div>
