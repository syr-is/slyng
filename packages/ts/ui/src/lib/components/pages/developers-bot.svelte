<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { getBot, onIntegrationsChange } from '@slyng/app-core/stores/integrations.svelte';
	import type { BotView } from '@slyng/types';
	import {
		Activity,
		Copy,
		Download,
		FileKey,
		FlaskConical,
		KeyRound,
		LayoutDashboard,
		LogIn,
		Rocket,
		Server,
		Slash,
		User
	} from '@lucide/svelte';
	import { onMount, untrack } from 'svelte';
	import { toast } from 'svelte-sonner';
	import BotCommands from '../fragments/developers/bot-commands.svelte';
	import BotCopy from '../fragments/developers/bot-copy.svelte';
	import BotDashboard from '../fragments/developers/bot-dashboard.svelte';
	import BotInstall from '../fragments/developers/bot-install.svelte';
	import BotKey from '../fragments/developers/bot-key.svelte';
	import BotProfile from '../fragments/developers/bot-profile.svelte';
	import BotSandbox from '../fragments/developers/bot-sandbox.svelte';
	import BotStatus from '../fragments/developers/bot-status.svelte';
	import BotSwitcher from '../fragments/developers/bot-switcher.svelte';
	import BotQuickStart from '../fragments/developers/bot-quick-start.svelte';
	import BotServers from '../fragments/developers/bot-servers.svelte';
	import BotSignIn from '../fragments/developers/bot-sign-in.svelte';
	import BotTokens from '../fragments/developers/bot-tokens.svelte';
	import SettingsLayout from '../fragments/settings/settings-layout.svelte';

	const all = [
		{ id: 'sandbox', label: 'Sandbox', icon: FlaskConical },
		{ id: 'status', label: 'Status', icon: Activity },
		{ id: 'profile', label: 'Profile', icon: User },
		{ id: 'tokens', label: 'Tokens', icon: KeyRound },
		{ id: 'key', label: 'Key', icon: FileKey },
		{ id: 'commands', label: 'Commands', icon: Slash },
		{ id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
		{ id: 'sign-in', label: 'Sign-in', icon: LogIn },
		{ id: 'servers', label: 'Servers', icon: Server },
		{ id: 'install', label: 'Install', icon: Download },
		{ id: 'copy', label: 'Copy settings', icon: Copy },
		{ id: 'start', label: 'Quick start', icon: Rocket }
	];

	const did = $derived(decodeURIComponent(page.params.did ?? ''));
	/** Null if there is no such bot, or not for them. */
	let loaded = $state<BotView | null>();
	// While another one loads, this one isn't shown in its place.
	const bot = $derived(loaded?.did === did ? loaded : null);
	const tabs = $derived(
		all.filter(({ id }) => {
			if (id === 'sandbox') return !!bot?.sandbox;
			if (id === 'copy') return !!bot?.sandboxes?.length;
			// Sites from before 1.4.1 don't count anything.
			return id !== 'status' || !!bot?.can;
		})
	);
	const active = $derived(
		tabs.find((t) => t.id === page.url.searchParams.get('tab'))?.id ??
			(bot?.sandbox ? 'sandbox' : 'profile')
	);

	async function load() {
		const asked = did;
		try {
			const found = await getBot(asked);
			if (asked === did) loaded = found;
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't load the bot");
		}
	}
	$effect(() => {
		void did;
		untrack(() => void load());
	});
	onMount(() => onIntegrationsChange(load));
</script>

<SettingsLayout
	title={bot?.display_name ?? 'Bot'}
	{tabs}
	{active}
	onSelect={(tab) => goto(`?tab=${tab}`, { replaceState: true, keepFocus: true })}
	onBack={() => goto('/developers')}
>
	{#snippet top()}
		{#if bot}<BotSwitcher {bot} />{/if}
	{/snippet}
	{#if bot}
		{#key bot.did}
			{#if active === 'sandbox' && bot.sandbox}
				<BotSandbox {bot} sandbox={bot.sandbox} />
			{:else if active === 'status'}
				<BotStatus {bot} />
			{:else if active === 'profile'}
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
			{:else if active === 'copy'}
				<BotCopy {bot} />
			{:else if active === 'install'}
				<BotInstall {bot} />
			{:else}
				<BotQuickStart />
			{/if}
		{/key}
	{:else if loaded === null}
		<p class="text-sm text-muted-foreground">
			This bot isn't yours, or it was deleted.
			<a href="/developers" class="text-primary underline">Your bots</a>
		</p>
	{/if}
</SettingsLayout>
