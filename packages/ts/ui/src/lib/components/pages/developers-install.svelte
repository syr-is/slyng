<script lang="ts">
	// Where an install link leads. Outside the app's own layout, like an invite,
	// so that signing in comes back here.
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import * as Avatar from '@slyng/ui/avatar';
	import { Button } from '@slyng/ui/button';
	import { checkAuth } from '@slyng/app-core/stores/auth.svelte';
	import { addBotToServer, getBotInstall } from '@slyng/app-core/stores/integrations.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import { missingPermissions, PERMISSION_LABELS, type BotInstallView } from '@slyng/types';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import PermissionSwitches from '../fragments/developers/permission-switches.svelte';

	const did = $derived(decodeURIComponent(page.params.did ?? ''));

	let bot = $state<BotInstallView | null>(null);
	let failure = $state<string | null>(null);
	let serverId = $state('');
	let refused = $state(0n);
	let adding = $state(false);
	let added = $state(false);

	const server = $derived(bot?.servers.find((s) => s.id === serverId));
	const asked = $derived(BigInt(bot?.permissions ?? 0));
	const grantable = $derived(BigInt(server?.grantable ?? 0));
	const chosen = $derived(asked & grantable & ~refused);

	/** What it says it needs for a command, and wouldn't have. */
	const broken = $derived.by(() => {
		if (!bot || !server) return [];
		const held = chosen | BigInt(server.everyone);
		return bot.commands.flatMap(({ name, bot_permissions }) => {
			const missing = missingPermissions(held, BigInt(bot_permissions));
			return missing.length
				? [{ name, missing: missing.map((p) => PERMISSION_LABELS[p]).join(', ') }]
				: [];
		});
	});

	onMount(async () => {
		if (!(await checkAuth())) {
			await goto(`/login?redirect=${encodeURIComponent(page.url.pathname)}`, {
				replaceState: true
			});
			return;
		}
		try {
			bot = await getBotInstall(did);
			const open = bot.servers.filter((s) => !s.installed);
			if (open.length === 1) serverId = open[0].id;
		} catch (err) {
			failure = err instanceof Error ? err.message : "Couldn't load the bot";
		}
	});

	async function add() {
		adding = true;
		try {
			await addBotToServer(did, serverId, chosen);
			added = true;
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't add the bot");
		}
		adding = false;
	}

	function leave() {
		if (history.length > 1) history.back();
		else void goto('/channels/@me');
	}
</script>

<div class="h-dvh min-h-0 flex-1 overflow-y-auto bg-background">
	<main class="mx-auto flex min-h-full max-w-md flex-col justify-center gap-6 p-4 py-8">
		{#if failure}
			<p class="text-center text-sm">{failure}</p>
			<Button variant="outline" class="h-11" href="/channels/@me">Go to Slyng</Button>
		{:else if !bot}
			<p class="text-center text-sm text-muted-foreground">Loading…</p>
		{:else}
			<header class="flex flex-col items-center gap-2 text-center">
				<Avatar.Root class="h-20 w-20">
					{#if bot.avatar_url}<Avatar.Image src={proxied(bot.avatar_url)} alt="" />{/if}
					<Avatar.Fallback class="text-xl">
						{bot.display_name.slice(0, 2).toUpperCase()}
					</Avatar.Fallback>
				</Avatar.Root>
				<h1 class="max-w-full text-xl font-semibold break-words">{bot.display_name}</h1>
				<p class="max-w-full truncate text-xs text-muted-foreground">Bot · {bot.username}</p>
				{#if bot.sandbox}
					<p
						class="max-w-full rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs break-words"
					>
						Sandbox: {bot.sandbox}. Only for trying things out, on servers you own.
					</p>
				{/if}
				{#if bot.maker}
					<p class="max-w-full text-xs break-words text-muted-foreground">
						Made by {bot.maker.name}{bot.maker.members.length
							? `: ${bot.maker.members.join(', ')}`
							: ''}
					</p>
				{/if}
				{#if bot.description}
					<p class="max-w-full text-sm break-words whitespace-pre-wrap">{bot.description}</p>
				{/if}
			</header>

			{#if added && server}
				<p class="text-center text-sm">{bot.display_name} is now in {server.name}.</p>
				<Button class="h-11" href="/channels/{encodeURIComponent(server.id)}">
					<span class="truncate">Open {server.name}</span>
				</Button>
			{:else if !bot.servers.length}
				<p class="text-center text-sm text-muted-foreground">
					{bot.sandbox
						? 'You need a server of your own to add a sandbox to it. Its page can make one for testing.'
						: 'You need to manage a server to add a bot to it.'}
				</p>
				<Button variant="outline" class="h-11" onclick={leave}>Back</Button>
			{:else}
				<label class="space-y-2">
					<span class="block text-sm font-medium">Add it to</span>
					<select
						bind:value={serverId}
						class="flex h-11 w-full rounded-md border border-input bg-background px-3 text-base shadow-xs md:text-sm"
					>
						<option value="" disabled>Pick a server</option>
						{#each bot.servers as s (s.id)}
							<option value={s.id} disabled={s.installed}>
								{s.name}{s.installed ? ' (already there)' : ''}
							</option>
						{/each}
					</select>
				</label>

				{#if asked && server}
					<section class="space-y-2">
						<h2 class="text-sm font-medium">It asks to</h2>
						<PermissionSwitches
							value={chosen}
							shown={asked}
							{grantable}
							onChange={(value) => (refused = asked & grantable & ~value)}
						/>
						<p class="text-xs text-muted-foreground">
							The ones you leave on go into a role for the bot. It can also do what everyone on the
							server can.
						</p>
					</section>
				{/if}

				{#if broken.length}
					<section role="status" class="rounded-lg border border-border bg-muted/40 p-3 text-sm">
						<h2 class="font-medium">Some commands won't work this way</h2>
						<ul class="mt-1 space-y-1 text-muted-foreground">
							{#each broken as { name, missing } (name)}
								<li class="break-words">
									<span class="font-medium text-foreground">/{name}</span> needs: {missing}
								</li>
							{/each}
						</ul>
					</section>
				{/if}

				<div class="flex gap-2">
					<Button variant="outline" class="h-11 flex-1" onclick={leave}>Cancel</Button>
					<Button
						class="h-11 flex-1"
						disabled={!server || server.installed || adding}
						onclick={add}
					>
						Add bot
					</Button>
				</div>
			{/if}
		{/if}
	</main>
</div>
