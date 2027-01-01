<script lang="ts">
	// Someone's bots. Each opens a page of its own.
	import { goto } from '$app/navigation';
	import * as Avatar from '@slyng/ui/avatar';
	import { Button } from '@slyng/ui/button';
	import { listBots, onIntegrationsChange } from '@slyng/app-core/stores/integrations.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import { listTeams } from '@slyng/app-core/stores/bot-teams';
	import { mayWithTeam, type BotTeamView, type BotView } from '@slyng/types';
	import { ArrowLeft, ChevronRight } from '@lucide/svelte';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import BotDialog from '../fragments/bot-dialog.svelte';
	import Invitations from '../fragments/developers/invitations.svelte';
	import { roleLabel } from '../fragments/developers/roles';
	import TeamDialog from '../fragments/developers/team-dialog.svelte';
	import SecretDialog from '../fragments/secret-dialog.svelte';

	let bots = $state<BotView[] | null>(null);
	let teams = $state<BotTeamView[]>([]);
	let creating = $state(false);
	let teaming = $state(false);
	let made = $state<{ bot: BotView; token: string } | null>(null);

	async function load() {
		try {
			[bots, teams] = await Promise.all([listBots(), listTeams()]);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't load your bots");
		}
	}
	onMount(() => {
		void load();
		return onIntegrationsChange(load);
	});

	const own = $derived(bots?.filter((bot) => !bot.team));
	const teamLink = (team: BotTeamView) => `/developers/teams/${encodeURIComponent(team.id)}`;
	const link = (bot: BotView) => `/developers/${encodeURIComponent(bot.did)}`;
</script>

{#snippet list(bots: BotView[])}
	<ul class="divide-y divide-border rounded-lg border border-border bg-card">
		{#each bots as bot (bot.did)}
			<li>
				<a href={link(bot)} class="flex items-center gap-3 p-3 hover:bg-accent/50">
					<Avatar.Root class="h-10 w-10 shrink-0">
						{#if bot.avatar_url}<Avatar.Image src={proxied(bot.avatar_url)} alt="" />{/if}
						<Avatar.Fallback class="text-xs">
							{bot.display_name.slice(0, 2).toUpperCase()}
						</Avatar.Fallback>
					</Avatar.Root>
					<span class="min-w-0 flex-1">
						<span class="block truncate text-sm font-medium">{bot.display_name}</span>
						<span class="block truncate text-xs text-muted-foreground">
							{bot.is_public ? 'Public' : 'Private'} · {bot.server_count === 1
								? '1 server'
								: `${bot.server_count} servers`} · {bot.username}
						</span>
					</span>
					<ChevronRight class="h-4 w-4 shrink-0 text-muted-foreground" />
				</a>
			</li>
		{/each}
	</ul>
{/snippet}

<main class="min-w-0 flex-1 overflow-y-auto">
	<div class="mx-auto max-w-2xl p-4 pb-24 md:p-6 md:pb-24">
		<div class="mb-2 flex items-center gap-2">
			<Button variant="ghost" size="icon-lg" href="/channels/@me" aria-label="Back">
				<ArrowLeft />
			</Button>
			<h1 class="min-w-0 flex-1 truncate text-xl font-semibold">Developers</h1>
			<Button class="h-9" onclick={() => (creating = true)}>New bot</Button>
		</div>
		<p class="mb-6 text-sm text-muted-foreground">
			Bots are accounts for programs you run. They join servers and get roles like anyone else.
			<a
				class="text-primary hover:underline"
				href="https://docs.slyng.gg/bots"
				target="_blank"
				rel="noopener">Read the docs</a
			>
			or
			<a class="text-primary hover:underline" href="/bots">see the public bots</a>.
		</p>

		<Invitations />

		{#if own?.length}
			{@render list(own)}
		{:else if own && !teams.length}
			<p class="rounded-lg border border-border p-6 text-center text-sm text-muted-foreground">
				You have no bots.
			</p>
		{/if}

		{#each teams as team (team.id)}
			{@const its = bots?.filter((bot) => bot.team?.id === team.id) ?? []}
			<section class="mt-8" aria-label={team.name}>
				<div class="mb-2 flex items-center gap-2">
					<h2 class="min-w-0 flex-1 truncate text-sm font-medium">
						{team.name}
						<span class="font-normal text-muted-foreground">
							· {roleLabel(team.role)} · {team.members === 1
								? '1 member'
								: `${team.members} members`}
						</span>
					</h2>
					<Button variant="ghost" class="h-9" href={teamLink(team)} aria-label="Manage {team.name}">
						Manage
					</Button>
				</div>
				{#if its.length}
					{@render list(its)}
				{:else}
					<p class="rounded-lg border border-border p-4 text-sm text-muted-foreground">
						No bots yet. Make one for the team, or move one of yours here on its page.
					</p>
				{/if}
			</section>
		{/each}

		{#if bots}
			<p class="mt-8 text-sm text-muted-foreground">
				Working with others?
				<button type="button" class="text-primary hover:underline" onclick={() => (teaming = true)}>
					Make a team
				</button>
			</p>
		{/if}
	</div>
</main>

{#if creating}
	<BotDialog
		teams={teams.filter((team) => mayWithTeam(team.role, 'add_bot'))}
		onCreated={(bot, token) => (made = { bot, token })}
		onClose={() => (creating = false)}
	/>
{/if}

{#if teaming}
	<TeamDialog onCreated={(team) => goto(teamLink(team))} onClose={() => (teaming = false)} />
{/if}

{#if made}
	{@const { bot, token } = made}
	<SecretDialog
		title="Token for {bot.display_name}"
		secret={token}
		filename="slyng-bot-token.txt"
		hint="Whoever has it can act as the bot."
		onClose={() => {
			const next = `${link(bot)}?tab=start`;
			made = null;
			void goto(next);
		}}
	/>
{/if}
