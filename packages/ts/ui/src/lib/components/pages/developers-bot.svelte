<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { listBots, onIntegrationsChange } from '@slyng/app-core/stores/integrations.svelte';
	import type { BotView } from '@slyng/types';
	import {
		Download,
		FileKey,
		KeyRound,
		LayoutDashboard,
		LogIn,
		Rocket,
		Server,
		Slash,
		User
	} from '@lucide/svelte';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import BotCommands from '../fragments/developers/bot-commands.svelte';
	import BotDashboard from '../fragments/developers/bot-dashboard.svelte';
	import BotInstall from '../fragments/developers/bot-install.svelte';
	import BotKey from '../fragments/developers/bot-key.svelte';
	import BotProfile from '../fragments/developers/bot-profile.svelte';
	import BotQuickStart from '../fragments/developers/bot-quick-start.svelte';
	import BotServers from '../fragments/developers/bot-servers.svelte';
	import BotSignIn from '../fragments/developers/bot-sign-in.svelte';
	import BotTokens from '../fragments/developers/bot-tokens.svelte';
	import SettingsLayout from '../fragments/settings/settings-layout.svelte';

	const tabs = [
		{ id: 'profile', label: 'Profile', icon: User },
		{ id: 'tokens', label: 'Tokens', icon: KeyRound },
		{ id: 'key', label: 'Key', icon: FileKey },
		{ id: 'commands', label: 'Commands', icon: Slash },
		{ id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
		{ id: 'sign-in', label: 'Sign-in', icon: LogIn },
		{ id: 'servers', label: 'Servers', icon: Server },
		{ id: 'install', label: 'Install', icon: Download },
		{ id: 'start', label: 'Quick start', icon: Rocket }
	];

	const did = $derived(decodeURIComponent(page.params.did ?? ''));
	const active = $derived(
		tabs.find((t) => t.id === page.url.searchParams.get('tab'))?.id ?? 'profile'
	);
	let bots = $state<BotView[] | null>(null);
	const bot = $derived(bots?.find((b) => b.did === did));

	async function load() {
		try {
			bots = await listBots();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't load the bot");
		}
	}
	onMount(() => {
		void load();
		return onIntegrationsChange(load);
	});
</script>

<SettingsLayout
	title={bot?.display_name ?? 'Bot'}
	{tabs}
	{active}
	onSelect={(tab) => goto(`?tab=${tab}`, { replaceState: true, keepFocus: true })}
	onBack={() => goto('/developers')}
>
	{#if bot}
		{#key bot.did}
			{#if active === 'profile'}
				<BotProfile {bot} />
			{:else if active === 'tokens'}
				<BotTokens {bot} />
			{:else if active === 'key'}
				<BotKey {bot} />
			{:else if active === 'commands'}
				<BotCommands {bot} />
			{:else if active === 'dashboard'}
				<BotDashboard {bot} />
			{:else if active === 'sign-in'}
				<BotSignIn {bot} />
			{:else if active === 'servers'}
				<BotServers {bot} />
			{:else if active === 'install'}
				<BotInstall {bot} />
			{:else}
				<BotQuickStart />
			{/if}
		{/key}
	{:else if bots}
		<p class="text-sm text-muted-foreground">
			This bot isn't yours, or it was deleted.
			<a href="/developers" class="text-primary underline">Your bots</a>
		</p>
	{/if}
</SettingsLayout>
