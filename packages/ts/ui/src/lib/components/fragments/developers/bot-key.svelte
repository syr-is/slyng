<script lang="ts">
	import * as Dialog from '@slyng/ui/dialog';
	import { Button } from '@slyng/ui/button';
	import { Input } from '@slyng/ui/input';
	import {
		endBotKey,
		getBotKey,
		makeBotKey,
		mayWith,
		onIntegrationsChange
	} from '@slyng/app-core/stores/integrations.svelte';
	import { formatAgo } from '@slyng/app-core/utils/date';
	import type { BotKeyView, BotView } from '@slyng/types';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import SecretDialog from '../secret-dialog.svelte';
	import MadeBy from './made-by.svelte';
	import { tellProblem } from './problem';
	import SwitchRow from './switch-row.svelte';

	const { bot }: { bot: BotView } = $props();

	const mayChange = $derived(mayWith(bot, 'secrets'));
	let key = $state<BotKeyView | null>();
	let secret = $state<string | null>(null);
	let busy = $state(false);
	let asking = $state<'replace' | 'end' | null>(null);
	let stolen = $state(false);
	let since = $state('');

	async function load() {
		try {
			key = (await getBotKey(bot.did)).key;
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't load the key");
		}
	}
	onMount(() => {
		void load();
		return onIntegrationsChange(load);
	});

	function open(what: 'replace' | 'end') {
		asking = what;
		stolen = false;
		since = '';
	}
	async function run(change: () => Promise<unknown>) {
		busy = true;
		try {
			await change();
			asking = null;
			await load();
		} catch (err) {
			tellProblem(err, "That didn't work");
		}
		busy = false;
	}
	const create = () => run(async () => (secret = await makeBotKey(bot.did)));
	const confirm = () =>
		run(async () => {
			const compromised_since = stolen && since ? new Date(since).toISOString() : undefined;
			if (asking === 'replace') secret = await makeBotKey(bot.did, { compromised_since });
			else await endBotKey(bot.did, compromised_since);
		});
</script>

<h1 class="mb-1 text-xl font-semibold">Key</h1>
<p class="mb-4 text-sm text-muted-foreground">
	With a key the bot can ask people whether it may act for them, and signs what it does. Your
	browser makes it. This site only learns the public half.
</p>

{#if key}
	<div class="space-y-3 rounded-lg border border-border bg-card p-3">
		<div>
			<p class="font-mono text-xs break-all" data-testid="bot-key">{key.key}</p>
			<p class="mt-1 text-xs text-muted-foreground">
				Created {formatAgo(key.created_at)} ·
				{key.last_used_at ? `Last used ${formatAgo(key.last_used_at)}` : 'Never used'}
			</p>
			<MadeBy {bot} of={key} />
		</div>
		{#if mayChange}
			<div class="flex flex-wrap gap-2">
				<Button variant="outline" class="h-9" onclick={() => open('replace')}>Replace</Button>
				<Button variant="destructive" class="h-9" onclick={() => open('end')}>End key</Button>
			</div>
		{/if}
	</div>
	<p class="mt-4 text-sm text-muted-foreground">
		What people allowed already goes on without this key. To end that too, delete the bot or ask
		them to end it in their settings.
	</p>
{:else if key === null}
	<p class="mb-4 rounded-lg border border-border p-6 text-center text-sm text-muted-foreground">
		No key yet. A program that has one of its own can also register it with the bot's token.
	</p>
	{#if mayChange}<Button disabled={busy} onclick={create}>Create key</Button>{/if}
{/if}

{#if asking}
	<Dialog.Root open onOpenChange={(on) => !on && (asking = null)}>
		<Dialog.Content class="sm:max-w-md">
			<Dialog.Header>
				<Dialog.Title>{asking === 'replace' ? 'Replace the key?' : 'End the key?'}</Dialog.Title>
				<Dialog.Description>
					{asking === 'replace'
						? "The one it has now stops working at once. Give the program the new one, or it can't ask anyone."
						: "The bot can't ask people anything until it has a new one."}
				</Dialog.Description>
			</Dialog.Header>
			<SwitchRow
				label="Somebody else may have it"
				hint="Nothing it signed from then on counts"
				checked={stolen}
				onChange={(on) => (stolen = on)}
			/>
			{#if stolen}
				<label class="space-y-2">
					<span class="block text-sm font-medium">Since when</span>
					<Input type="datetime-local" bind:value={since} />
				</label>
			{/if}
			<Dialog.Footer>
				<Button variant="outline" onclick={() => (asking = null)}>Cancel</Button>
				<Button variant="destructive" disabled={busy || (stolen && !since)} onclick={confirm}>
					{asking === 'replace' ? 'Replace key' : 'End key'}
				</Button>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>
{/if}

{#if secret}
	<SecretDialog
		title="Key of {bot.display_name}"
		{secret}
		filename="slyng-bot-key.txt"
		hint="Whoever has it and a token of the bot can ask people in its name."
		onClose={() => (secret = null)}
	/>
{/if}
