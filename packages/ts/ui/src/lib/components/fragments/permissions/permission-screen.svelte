<script lang="ts">
	/**
	 * Asks someone whether a bot may act for them, or a website may know them.
	 * It only takes data and gives back what was chosen, so whoever shows it does
	 * the rest. Leaving it is never a yes.
	 * https://docs.slyng.gg/specs/bot-grants#the-permission-screen
	 */
	import * as Avatar from '@slyng/ui/avatar';
	import { Button } from '@slyng/ui/button';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import {
		abilityText,
		DEFAULT_GRANT_DAYS,
		GRANT_DAYS,
		isSensitive,
		type AbilityId,
		type GrantDays,
		type PermissionAnswer,
		type PermissionAsk
	} from '@slyng/types';
	import { onMount } from 'svelte';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import { toast } from 'svelte-sonner';
	import SwitchRow from '../developers/switch-row.svelte';
	import { identityText } from './texts';

	const {
		ask,
		onAllow,
		onRefuse
	}: {
		ask: PermissionAsk;
		/** What it throws is shown, and the screen stays. */
		onAllow: (answer: PermissionAnswer) => Promise<unknown>;
		onRefuse: () => unknown;
	} = $props();

	/** So that a click meant for something else doesn't land on a button here. */
	const PAUSE_MS = 500;
	const DAYS = new Map<GrantDays, string>([
		[1, 'One day'],
		[30, '30 days'],
		[90, '90 days'],
		[null, 'Until I remove it']
	]);

	/** Only what they changed themselves. */
	const switched = new SvelteMap<AbilityId, boolean>();
	const isOn = (id: AbilityId) => switched.get(id) ?? !isSensitive(id);
	const chosen = $derived(ask.abilities.map((a) => a.id).filter(isOn));
	const missing = $derived(ask.abilities.some((a) => a.required && !isOn(a.id)));

	// svelte-ignore state_referenced_locally
	let everywhere = $state(!ask.limited);
	// svelte-ignore state_referenced_locally
	const picked = new SvelteSet<string>(ask.limited ? ask.servers.map((s) => s.id) : []);
	let server = $state('');
	let days = $state<GrantDays>(DEFAULT_GRANT_DAYS);
	let ready = $state(false);
	let busy = $state(false);
	let framed = $state(true);

	const needsServers = $derived(chosen.some((id) => abilityText(id).inServers));
	const inOne = $derived(ask.identity === 'server');
	const covered = $derived(
		ask.servers.map((s) => s.id).filter((id) => (inOne ? id === server : picked.has(id)))
	);
	const servers = $derived(inOne || (needsServers && !everywhere) ? covered : null);
	const problem = $derived.by(() => {
		if (missing) return `${ask.name} can't work without what is marked as needed.`;
		if (ask.abilities.length && !chosen.length) return 'Turn on what you want to allow.';
		if (servers && !servers.length) return 'Pick a server.';
		return null;
	});

	onMount(() => {
		framed = window.top !== window.self;
		let timer: ReturnType<typeof setTimeout>;
		const pause = () => {
			ready = false;
			clearTimeout(timer);
			timer = setTimeout(() => (ready = true), PAUSE_MS);
		};
		const onVisible = () => document.visibilityState === 'visible' && pause();
		pause();
		window.addEventListener('focus', pause);
		document.addEventListener('visibilitychange', onVisible);
		return () => {
			clearTimeout(timer);
			window.removeEventListener('focus', pause);
			document.removeEventListener('visibilitychange', onVisible);
		};
	});

	async function answer(run: () => unknown) {
		if (!ready || busy) return;
		busy = true;
		try {
			await run();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "That didn't work");
		}
		busy = false;
	}
	const allow = () =>
		answer(() => onAllow({ identity: ask.identity, abilities: [...chosen], servers, days }));
</script>

{#if framed}
	<p class="p-4 text-center text-sm">Open this page on its own to answer.</p>
{:else}
	<div class="flex w-full flex-col gap-6" data-testid="permission-screen">
		<header class="flex flex-col items-center gap-2 text-center">
			<Avatar.Root class="h-16 w-16">
				{#if ask.avatar_url}<Avatar.Image src={proxied(ask.avatar_url)} alt="" />{/if}
				<Avatar.Fallback class="text-lg">{ask.name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
			</Avatar.Root>
			<h1 class="max-w-full text-xl font-semibold break-words">
				{ask.abilities.length
					? `Let ${ask.name} act for you?`
					: ask.kind === 'website'
						? `Sign in to ${ask.name}?`
						: `Let ${ask.name} know you?`}
			</h1>
			{#if ask.origin}
				<p class="max-w-full text-sm font-medium break-all">{ask.origin}</p>
			{/if}
			<p class="max-w-full text-sm break-words text-muted-foreground">
				{#if ask.sandbox}This is the sandbox {ask.sandbox}, for trying things out.{/if}
				{#if !ask.creator}Nobody knows who made it.
				{:else if ask.creator.certain}Made by {ask.creator.name}
				{:else if ask.creator.team}Made by a team that calls itself {ask.creator.name}
				{:else}Says it was made by {ask.creator.name}. This site can't tell if that's true.{/if}
			</p>
		</header>

		<section class="space-y-1">
			<h2 class="text-sm font-medium">What it learns about you</h2>
			<p class="text-sm text-muted-foreground">{identityText(ask.identity, ask.kind)}</p>
		</section>

		{#if ask.abilities.length}
			<section class="space-y-2">
				<h2 class="text-sm font-medium">What it wants to do as you</h2>
				<ul class="divide-y divide-border rounded-lg border border-border bg-card px-3">
					{#each ask.abilities as { id, why, required } (id)}
						{@const { title, warning } = abilityText(id)}
						<li class="py-1">
							<SwitchRow
								label={title}
								hint={[required && 'Needed.', warning].filter(Boolean).join(' ') || undefined}
								checked={isOn(id)}
								onChange={(on) => switched.set(id, on)}
							/>
							{#if why}
								<p class="pb-2 text-xs break-words text-muted-foreground">
									{ask.name} says: <q>{why}</q>
								</p>
							{/if}
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if inOne}
			<label class="space-y-2">
				<span class="block text-sm font-medium">Server</span>
				<select
					bind:value={server}
					class="flex h-11 w-full rounded-md border border-input bg-background px-3 text-base shadow-xs md:text-sm"
				>
					<option value="" disabled>Pick a server</option>
					{#each ask.servers as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
				</select>
			</label>
		{:else if needsServers}
			<section class="space-y-2">
				<h2 class="text-sm font-medium">Where</h2>
				<div class="divide-y divide-border rounded-lg border border-border bg-card px-3">
					{#if !ask.limited}
						<SwitchRow
							label="Every server where you both are"
							hint="Also ones you join later"
							checked={everywhere}
							onChange={(on) => (everywhere = on)}
						/>
					{/if}
					{#if !everywhere}
						{#each ask.servers as s (s.id)}
							<SwitchRow
								label={s.name}
								checked={picked.has(s.id)}
								onChange={(on) => (on ? picked.add(s.id) : picked.delete(s.id))}
							/>
						{:else}
							<p class="py-3 text-sm text-muted-foreground">You aren't in a server together.</p>
						{/each}
					{/if}
				</div>
			</section>
		{/if}

		<label class="space-y-2">
			<span class="block text-sm font-medium">How long</span>
			<select
				bind:value={days}
				class="flex h-11 w-full rounded-md border border-input bg-background px-3 text-base shadow-xs md:text-sm"
			>
				{#each GRANT_DAYS as choice (choice)}
					<option value={choice}>{DAYS.get(choice)}</option>
				{/each}
			</select>
			{#if days === null}
				<span class="block text-xs text-muted-foreground">This won't end by itself.</span>
			{/if}
		</label>

		<div class="space-y-3">
			{#if problem}<p role="status" class="text-sm">{problem}</p>{/if}
			<div class="flex gap-2">
				<Button
					variant="outline"
					class="h-11 flex-1"
					disabled={!ready || busy}
					onclick={() => answer(onRefuse)}
				>
					Refuse
				</Button>
				<Button class="h-11 flex-1" disabled={!ready || busy || !!problem} onclick={allow}>
					{ask.abilities.length ? 'Allow' : 'Continue'}
				</Button>
			</div>
			<p class="text-center text-xs text-muted-foreground">
				You can end this any time in Settings, under Connections.
			</p>
		</div>
	</div>
{/if}
