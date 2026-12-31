<script lang="ts">
	// Someone's bots. Each opens a page of its own.
	import { goto } from '$app/navigation';
	import * as Avatar from '@slyng/ui/avatar';
	import { Button } from '@slyng/ui/button';
	import { listBots, onIntegrationsChange } from '@slyng/app-core/stores/integrations.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import type { BotView } from '@slyng/types';
	import { ArrowLeft, ChevronRight } from '@lucide/svelte';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import BotDialog from '../fragments/bot-dialog.svelte';
	import SecretDialog from '../fragments/secret-dialog.svelte';

	let bots = $state<BotView[] | null>(null);
	let creating = $state(false);
	let made = $state<{ bot: BotView; token: string } | null>(null);

	async function load() {
		try {
			bots = await listBots();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't load your bots");
		}
	}
	onMount(() => {
		void load();
		return onIntegrationsChange(load);
	});

	const link = (bot: BotView) => `/developers/${encodeURIComponent(bot.did)}`;
</script>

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

		{#if bots?.length}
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
		{:else if bots}
			<p class="rounded-lg border border-border p-6 text-center text-sm text-muted-foreground">
				You have no bots.
			</p>
		{/if}
	</div>
</main>

{#if creating}
	<BotDialog
		onCreated={(bot, token) => (made = { bot, token })}
		onClose={() => (creating = false)}
	/>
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
