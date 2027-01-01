<script lang="ts">
	import { Button } from '@slyng/ui/button';
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Input } from '@slyng/ui/input';
	import {
		createBotToken,
		listBotTokens,
		mayWith,
		onIntegrationsChange,
		replaceBotToken,
		revokeBotToken
	} from '@slyng/app-core/stores/integrations.svelte';
	import { formatAgo } from '@slyng/app-core/utils/date';
	import {
		CreateBotTokenSchema,
		TOKEN_OVERLAPS,
		TOKENS_PER_BOT,
		type BotTokenView,
		type BotView
	} from '@slyng/types';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import ConfirmDialog from '../confirm-dialog.svelte';
	import SecretDialog from '../secret-dialog.svelte';
	import MadeBy from './made-by.svelte';
	import { tellProblem } from './problem';

	const { bot }: { bot: BotView } = $props();

	const mayChange = $derived(mayWith(bot, 'secrets'));
	let tokens = $state<BotTokenView[] | null>(null);
	let secret = $state<{ name: string; token: string } | null>(null);
	let revoking = $state<BotTokenView | null>(null);
	let replacing = $state<BotTokenView | null>(null);
	let overlap = $state<number>(24);
	let busy = $state(false);
	/** Replaced ones go by themselves. */
	const lasting = $derived(tokens?.filter((token) => !token.ends_at) ?? []);
	const OVERLAPS: Record<number, string> = {
		0: 'Stops at once',
		1: 'Works for another hour',
		24: 'Works for another day',
		168: 'Works for another week'
	};
	const until = (iso: string) =>
		new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

	async function replace() {
		if (!replacing) return;
		busy = true;
		try {
			const { info, token } = await replaceBotToken(bot.did, replacing.id, overlap);
			replacing = null;
			secret = { name: info.name, token };
			await load();
		} catch (err) {
			tellProblem(err, "Couldn't replace the token");
		}
		busy = false;
	}

	async function load() {
		try {
			tokens = await listBotTokens(bot.did);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't load the tokens");
		}
	}
	onMount(() => {
		void load();
		return onIntegrationsChange(load);
	});

	const form = superForm(defaults(zod4(CreateBotTokenSchema)), {
		SPA: true,
		validators: zod4Client(CreateBotTokenSchema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			try {
				const { info, token } = await createBotToken(bot.did, f.data.name);
				secret = { name: info.name, token };
				await load();
			} catch (err) {
				tellProblem(err, "Couldn't create the token");
			}
		}
	});
	const { form: data, enhance, submitting } = form;
</script>

<h1 class="mb-1 text-xl font-semibold">Tokens</h1>
<p class="mb-4 text-sm text-muted-foreground">
	A program signs in as the bot with a token. Use one for each place it runs, so you can revoke one
	without stopping the others. You can have {TOKENS_PER_BOT}.
</p>

{#if tokens?.length}
	<ul class="mb-4 divide-y divide-border rounded-lg border border-border bg-card">
		{#each tokens as token (token.id)}
			<li class="flex flex-wrap items-center gap-3 p-3">
				<div class="min-w-48 flex-1">
					<p class="truncate text-sm font-medium">{token.name}</p>
					<p class="text-xs text-muted-foreground">
						Created {formatAgo(token.created_at)} ·
						{token.last_used_at ? `Last used ${formatAgo(token.last_used_at)}` : 'Never used'}
					</p>
					{#if token.ends_at}
						<p class="text-xs text-muted-foreground">
							Replaced. Works until {until(token.ends_at)}
						</p>
					{/if}
					<MadeBy {bot} of={token} />
				</div>
				{#if mayChange}
					<div class="ml-auto flex gap-2">
						{#if !token.ends_at}
							<Button
								variant="outline"
								class="h-9"
								aria-label="Replace {token.name}"
								onclick={() => {
									overlap = token.replace_now ? 0 : 24;
									replacing = token;
								}}
							>
								Replace
							</Button>
						{/if}
						<Button
							variant="destructive"
							class="h-9"
							aria-label="Revoke {token.name}"
							onclick={() => (revoking = token)}
						>
							Revoke
						</Button>
					</div>
				{/if}
			</li>
		{/each}
	</ul>
{:else if tokens}
	<p class="mb-4 rounded-lg border border-border p-6 text-center text-sm text-muted-foreground">
		No tokens, so nothing can sign in as this bot.
	</p>
{/if}

{#if mayChange && tokens && lasting.length < TOKENS_PER_BOT}
	<form method="POST" use:enhance>
		<Form.Field {form} name="name">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>New token</Form.Label>
					<div class="flex gap-2">
						<Input
							{...props}
							bind:value={$data.name}
							placeholder="Where you'll use it"
							autocomplete="off"
						/>
						<Form.Button disabled={$submitting}>Create token</Form.Button>
					</div>
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>
	</form>
{/if}

{#if replacing}
	<Dialog.Root open onOpenChange={(open) => !open && (replacing = null)}>
		<Dialog.Content class="sm:max-w-md">
			<Dialog.Header>
				<Dialog.Title>Replace {replacing.name}?</Dialog.Title>
				<Dialog.Description>
					You get a new token. Put it where the old one is before that one stops.
				</Dialog.Description>
			</Dialog.Header>
			<label class="space-y-2">
				<span class="block text-sm font-medium">The old one</span>
				<select
					bind:value={overlap}
					class="flex h-11 w-full rounded-md border border-input bg-background px-3 text-base shadow-xs md:text-sm"
				>
					{#each TOKEN_OVERLAPS as hours (hours)}
						<option value={hours}>{OVERLAPS[hours]}</option>
					{/each}
				</select>
			</label>
			<Dialog.Footer>
				<Button variant="outline" onclick={() => (replacing = null)}>Cancel</Button>
				<Button disabled={busy} onclick={replace}>Replace token</Button>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>
{/if}

{#if revoking}
	{@const { id, name } = revoking}
	<ConfirmDialog
		title="Revoke {name}?"
		text="Whatever uses this token is disconnected at once and can't sign in again."
		action="Revoke token"
		run={async () => {
			await revokeBotToken(bot.did, id);
			await load();
		}}
		onClose={() => (revoking = null)}
	/>
{/if}

{#if secret}
	<SecretDialog
		title="Token: {secret.name}"
		secret={secret.token}
		filename="slyng-bot-token.txt"
		hint="Whoever has it can act as the bot."
		onClose={() => (secret = null)}
	/>
{/if}
