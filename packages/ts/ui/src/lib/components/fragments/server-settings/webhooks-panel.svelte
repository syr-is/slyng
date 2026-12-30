<script lang="ts">
	import * as Avatar from '@slyng/ui/avatar';
	import { Button } from '@slyng/ui/button';
	import * as DropdownMenu from '@slyng/ui/dropdown-menu';
	import {
		deleteWebhook,
		listWebhooks,
		onIntegrationsChange,
		renewWebhookUrl
	} from '@slyng/app-core/stores/integrations.svelte';
	import { getServerState } from '@slyng/app-core/stores/servers.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import type { WebhookView } from '@slyng/types';
	import { MoreVertical } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import ConfirmDialog from '../confirm-dialog.svelte';
	import SecretDialog from '../secret-dialog.svelte';
	import WebhookDialog from '../webhook-dialog.svelte';

	const { serverId }: { serverId: string } = $props();

	const serverState = getServerState();
	let webhooks = $state<WebhookView[] | null>(null);
	let editing = $state<WebhookView | 'new' | null>(null);
	let secret = $state<{ name: string; url: string } | null>(null);
	let asking = $state<{ kind: 'delete' | 'url'; webhook: WebhookView } | null>(null);

	async function load() {
		const id = serverId;
		try {
			const list = await listWebhooks(id);
			if (id === serverId) webhooks = list;
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't load webhooks");
		}
	}
	$effect(() => {
		void load();
		return onIntegrationsChange(load);
	});

	const channelName = (id: string) =>
		serverState.channels.find((c) => c.id === id)?.name ?? 'a channel in the trash';
</script>

<div class="mb-4 flex items-start justify-between gap-4">
	<p class="text-sm text-muted-foreground">
		Addresses that programs can post to, for build results, alerts and the like. Send JSON such as
		<code class="rounded bg-muted px-1 py-0.5 text-xs">{'{"content": "Build passed"}'}</code>.
	</p>
	<Button size="sm" class="shrink-0" onclick={() => (editing = 'new')}>New webhook</Button>
</div>

{#if webhooks?.length}
	<ul class="divide-y divide-border rounded-lg border border-border bg-card">
		{#each webhooks as webhook (webhook.id)}
			<li class="flex items-center gap-3 p-3">
				<Avatar.Root class="h-9 w-9 shrink-0">
					{#if webhook.avatar_url}<Avatar.Image src={proxied(webhook.avatar_url)} alt="" />{/if}
					<Avatar.Fallback class="text-xs">{webhook.name.slice(0, 2).toUpperCase()}</Avatar.Fallback
					>
				</Avatar.Root>
				<div class="min-w-0 flex-1">
					<p class="truncate text-sm font-medium">{webhook.name}</p>
					<p class="truncate text-xs text-muted-foreground">
						Posts in #{channelName(webhook.channel_id)}
					</p>
				</div>
				<DropdownMenu.Root>
					<DropdownMenu.Trigger
						aria-label="Options for {webhook.name}"
						class="flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-accent"
					>
						<MoreVertical class="h-4 w-4" />
					</DropdownMenu.Trigger>
					<DropdownMenu.Content align="end" class="w-44">
						<DropdownMenu.Item onclick={() => (editing = webhook)}>Edit</DropdownMenu.Item>
						<DropdownMenu.Item onclick={() => (asking = { kind: 'url', webhook })}>
							New address
						</DropdownMenu.Item>
						<DropdownMenu.Item
							class="text-destructive"
							onclick={() => (asking = { kind: 'delete', webhook })}
						>
							Delete
						</DropdownMenu.Item>
					</DropdownMenu.Content>
				</DropdownMenu.Root>
			</li>
		{/each}
	</ul>
{:else if webhooks}
	<p class="rounded-lg border border-border p-6 text-center text-sm text-muted-foreground">
		This server has no webhooks.
	</p>
{/if}

{#if editing}
	<WebhookDialog
		{serverId}
		webhook={editing === 'new' ? undefined : editing}
		onUrl={(name, url) => (secret = { name, url })}
		onClose={() => (editing = null)}
	/>
{/if}

{#if asking}
	{@const { kind, webhook } = asking}
	{#if kind === 'delete'}
		<ConfirmDialog
			title="Delete {webhook.name}?"
			text="Its address stops working. The messages it posted stay."
			action="Delete webhook"
			run={() => deleteWebhook(serverId, webhook.id)}
			onClose={() => (asking = null)}
		/>
	{:else}
		<ConfirmDialog
			title="Replace the address of {webhook.name}?"
			text="The old one stops working at once. Whatever posts to it needs the new one."
			action="Replace address"
			run={async () =>
				(secret = { name: webhook.name, ...(await renewWebhookUrl(serverId, webhook.id)) })}
			onClose={() => (asking = null)}
		/>
	{/if}
{/if}

{#if secret}
	<SecretDialog
		title="Address of {secret.name}"
		secret={secret.url}
		filename="slyng-webhook.txt"
		hint="Whoever has it can post in the channel."
		onClose={() => (secret = null)}
	/>
{/if}
