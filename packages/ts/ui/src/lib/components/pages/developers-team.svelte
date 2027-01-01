<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { getTeam } from '@slyng/app-core/stores/bot-teams';
	import { listBots, onIntegrationsChange } from '@slyng/app-core/stores/integrations.svelte';
	import { RequestError } from '@slyng/app-core/idp-fetch';
	import type { BotTeamView, BotView } from '@slyng/types';
	import { History, Settings, Users } from '@lucide/svelte';
	import { onMount } from 'svelte';
	import { tellProblem } from '../fragments/developers/problem';
	import TeamActivity from '../fragments/developers/team-activity.svelte';
	import TeamMembers from '../fragments/developers/team-members.svelte';
	import TeamSettings from '../fragments/developers/team-settings.svelte';
	import SettingsLayout from '../fragments/settings/settings-layout.svelte';

	const tabs = [
		{ id: 'members', label: 'Members', icon: Users },
		{ id: 'activity', label: 'Activity', icon: History },
		{ id: 'settings', label: 'Settings', icon: Settings }
	];
	const id = $derived(decodeURIComponent(page.params.team ?? ''));
	const active = $derived(
		tabs.find((t) => t.id === page.url.searchParams.get('tab'))?.id ?? 'members'
	);
	/** Null if it isn't theirs, or not anymore. */
	let team = $state<BotTeamView | null>();
	let bots = $state<BotView[]>([]);

	async function load() {
		try {
			[team, bots] = await Promise.all([
				getTeam(id),
				listBots().then((all) => all.filter((bot) => bot.team?.id === id))
			]);
		} catch (err) {
			if (err instanceof RequestError && err.status === 404) team = null;
			else tellProblem(err, "Couldn't load the team");
		}
	}
	onMount(() => {
		void load();
		return onIntegrationsChange(load);
	});
</script>

<SettingsLayout
	title={team?.name ?? 'Team'}
	{tabs}
	{active}
	onSelect={(tab) => goto(`?tab=${tab}`, { replaceState: true, keepFocus: true })}
	onBack={() => goto('/developers')}
>
	{#if team}
		{#if active === 'members'}
			<TeamMembers {team} {bots} />
		{:else if active === 'activity'}
			<TeamActivity {team} />
		{:else}
			<TeamSettings {team} />
		{/if}
	{:else if team === null}
		<p class="text-sm text-muted-foreground">
			You aren't in this team, or it was deleted.
			<a href="/developers" class="text-primary underline">Your bots</a>
		</p>
	{/if}
</SettingsLayout>
