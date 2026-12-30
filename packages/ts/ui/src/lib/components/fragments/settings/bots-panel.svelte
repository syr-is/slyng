<script lang="ts">
	import * as Avatar from '@slyng/ui/avatar';
	import { Button } from '@slyng/ui/button';
	import * as DropdownMenu from '@slyng/ui/dropdown-menu';
	import {
		addBotToServer,
		deleteBot,
		listBots,
		onIntegrationsChange,
		renewBotToken
	} from '@slyng/app-core/stores/integrations.svelte';
	import { getServerState } from '@slyng/app-core/stores/servers.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import type { BotView } from '@slyng/types';
	import { MoreVertical } from '@lucide/svelte';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import BotDialog from '../bot-dialog.svelte';
	import ConfirmDialog from '../confirm-dialog.svelte';
	import SafeLink from '../safe-link.svelte';
	import SecretDialog from '../secret-dialog.svelte';

	const serverState = getServerState();
	let bots = $state<BotView[] | null>(null);
	let editing = $state<BotView | 'new' | null>(null);
	let secret = $state<{ name: string; token: string } | null>(null);
	let asking = $state<{ kind: 'delete' | 'token'; bot: BotView } | null>(null);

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

	async function add(bot: BotView, serverId: string, name: string) {
		try {
			await addBotToServer(bot.did, serverId);
			toast.success(`${bot.display_name} is now in ${name}`);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't add the bot");
		}
	}
</script>

<div class="mb-4 flex items-start justify-between gap-4">
	<p class="text-sm text-muted-foreground">
		Accounts for programs you run. Give them roles like anyone else.
		<SafeLink href="https://github.com/syr-is/slyng#bots-and-webhooks" class="underline">
			How to write one
		</SafeLink>
	</p>
	<Button size="sm" class="shrink-0" onclick={() => (editing = 'new')}>New bot</Button>
</div>

{#if bots?.length}
	<ul class="divide-y divide-border rounded-lg border border-border bg-card">
		{#each bots as bot (bot.did)}
			{@const elsewhere = serverState.servers.filter(
				(s) => !bot.servers.some((b) => b.id === s.id)
			)}
			<li class="flex items-center gap-3 p-3">
				<Avatar.Root class="h-9 w-9 shrink-0">
					{#if bot.avatar_url}<Avatar.Image src={proxied(bot.avatar_url)} alt="" />{/if}
					<Avatar.Fallback class="text-xs"
						>{bot.display_name.slice(0, 2).toUpperCase()}</Avatar.Fallback
					>
				</Avatar.Root>
				<div class="min-w-0 flex-1">
					<p class="truncate text-sm font-medium">{bot.display_name}</p>
					<p class="truncate text-xs text-muted-foreground">
						{bot.username} · {bot.servers.map((s) => s.name).join(', ') || 'Not in a server yet'}
					</p>
				</div>
				<DropdownMenu.Root>
					<DropdownMenu.Trigger
						aria-label="Options for {bot.display_name}"
						class="flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-accent"
					>
						<MoreVertical class="h-4 w-4" />
					</DropdownMenu.Trigger>
					<DropdownMenu.Content align="end" class="w-52">
						{#if elsewhere.length}
							<DropdownMenu.Sub>
								<DropdownMenu.SubTrigger>Add to server</DropdownMenu.SubTrigger>
								<DropdownMenu.SubContent class="max-h-72 overflow-y-auto">
									{#each elsewhere as server (server.id)}
										<DropdownMenu.Item onclick={() => add(bot, server.id, server.name)}>
											{server.name}
										</DropdownMenu.Item>
									{/each}
								</DropdownMenu.SubContent>
							</DropdownMenu.Sub>
						{/if}
						<DropdownMenu.Item onclick={() => (editing = bot)}>Edit</DropdownMenu.Item>
						<DropdownMenu.Item onclick={() => (asking = { kind: 'token', bot })}>
							New token
						</DropdownMenu.Item>
						<DropdownMenu.Item
							class="text-destructive"
							onclick={() => (asking = { kind: 'delete', bot })}
						>
							Delete
						</DropdownMenu.Item>
					</DropdownMenu.Content>
				</DropdownMenu.Root>
			</li>
		{/each}
	</ul>
{:else if bots}
	<p class="rounded-lg border border-border p-6 text-center text-sm text-muted-foreground">
		You have no bots.
	</p>
{/if}

{#if editing}
	<BotDialog
		bot={editing === 'new' ? undefined : editing}
		onToken={(name, token) => (secret = { name, token })}
		onClose={() => (editing = null)}
	/>
{/if}

{#if asking}
	{@const { kind, bot } = asking}
	{#if kind === 'delete'}
		<ConfirmDialog
			title="Delete {bot.display_name}?"
			text="It leaves every server and its token stops working. Its messages stay."
			action="Delete bot"
			run={() => deleteBot(bot.did)}
			onClose={() => (asking = null)}
		/>
	{:else}
		<ConfirmDialog
			title="Replace the token of {bot.display_name}?"
			text="The old one stops working at once, so the bot is offline until it has the new one."
			action="Replace token"
			run={async () => (secret = { name: bot.display_name, ...(await renewBotToken(bot.did)) })}
			onClose={() => (asking = null)}
		/>
	{/if}
{/if}

{#if secret}
	<SecretDialog
		title="Token for {secret.name}"
		secret={secret.token}
		filename="slyng-bot-token.txt"
		hint="Whoever has it can act as the bot."
		onClose={() => (secret = null)}
	/>
{/if}
