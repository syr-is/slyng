<script lang="ts">
	import { goto } from '$app/navigation';
	import { Button } from '@slyng/ui/button';
	import * as Form from '@slyng/ui/form';
	import { Input } from '@slyng/ui/input';
	import { deleteBot, mayWith, updateBot } from '@slyng/app-core/stores/integrations.svelte';
	import { BotProfileSchema, type BotView } from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import ConfirmDialog from '../confirm-dialog.svelte';
	import ImageField from '../image-field.svelte';
	import BotOwner from './bot-owner.svelte';

	const { bot }: { bot: BotView } = $props();

	// What someone is typing stays, whatever else changes about the bot.
	// svelte-ignore state_referenced_locally
	const start = { display_name: bot.display_name, description: bot.description };
	// svelte-ignore state_referenced_locally
	let avatar = $state(bot.avatar_url);
	let deleting = $state(false);

	const others = $derived.by(() => {
		const names = (bot.sandboxes ?? []).map(({ name }) => name);
		if (!names.length) return '';
		return ` Its sandboxes are deleted too, with their test servers: ${names.join(', ')}.`;
	});

	const form = superForm(defaults(start, zod4(BotProfileSchema)), {
		SPA: true,
		resetForm: false,
		validators: zod4Client(BotProfileSchema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			try {
				// Shown with the time of the last change added, which isn't part of it.
				const saved = await updateBot(bot.did, {
					...f.data,
					...(avatar === bot.avatar_url ? {} : { avatar_url: avatar })
				});
				avatar = saved.avatar_url;
				toast.success('Saved');
			} catch (err) {
				toast.error(err instanceof Error ? err.message : "Couldn't save the bot");
			}
		}
	});
	const { form: data, enhance, submitting } = form;
</script>

<h1 class="mb-4 text-xl font-semibold">Profile</h1>
<form method="POST" use:enhance>
	<fieldset disabled={!mayWith(bot, 'write')} class="space-y-4">
		<Form.Field {form} name="display_name">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Name</Form.Label>
					<Input {...props} bind:value={$data.display_name} autocomplete="off" />
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>
		<ImageField label="Picture" value={avatar} onChange={(url) => (avatar = url)} />
		<Form.Field {form} name="description">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Description</Form.Label>
					<textarea
						{...props}
						bind:value={$data.description}
						rows="4"
						class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs"
					></textarea>
				{/snippet}
			</Form.Control>
			<Form.Description>Shown on its profile and on the install page.</Form.Description>
			<Form.FieldErrors />
		</Form.Field>
		<Form.Button disabled={$submitting}>Save</Form.Button>
	</fieldset>
</form>

<BotOwner {bot} />

<dl class="mt-8 space-y-2 rounded-lg border border-border bg-card p-4 text-xs">
	<div class="flex justify-between gap-4">
		<dt class="text-muted-foreground">Username</dt>
		<dd class="truncate font-mono">{bot.username}</dd>
	</div>
	<div class="flex justify-between gap-4">
		<dt class="text-muted-foreground">DID</dt>
		<dd class="font-mono break-all select-all">{bot.did}</dd>
	</div>
</dl>

{#if mayWith(bot, 'delete') && !bot.sandbox}
	<Button variant="destructive" class="mt-8" onclick={() => (deleting = true)}>Delete bot</Button>
{/if}

{#if deleting}
	<ConfirmDialog
		title="Delete {bot.display_name}?"
		text={'It leaves every server and its tokens stop working. Its messages stay.' + others}
		action="Delete"
		run={async () => {
			await deleteBot(bot.did);
			await goto('/developers');
		}}
		onClose={() => (deleting = false)}
	/>
{/if}
