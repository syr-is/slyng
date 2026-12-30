<script lang="ts">
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Input } from '@slyng/ui/input';
	import { createBot, updateBot } from '@slyng/app-core/stores/integrations.svelte';
	import { CreateBotSchema, type BotView } from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import ImageField from './image-field.svelte';

	/** Makes a new bot, or edits the one given. */
	const {
		bot,
		onToken,
		onClose
	}: { bot?: BotView; onToken: (name: string, token: string) => void; onClose: () => void } =
		$props();

	// svelte-ignore state_referenced_locally
	const start = { username: bot?.username ?? '', display_name: bot?.display_name ?? '' };
	// svelte-ignore state_referenced_locally
	let avatar = $state(bot?.avatar_url ?? null);
	const form = superForm(defaults(start, zod4(CreateBotSchema)), {
		SPA: true,
		resetForm: false,
		validators: zod4Client(CreateBotSchema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			try {
				if (bot) {
					// Shown with the time of the last change added, which isn't part of it.
					await updateBot(bot.did, {
						display_name: f.data.display_name,
						...(avatar === bot.avatar_url ? {} : { avatar_url: avatar })
					});
				} else {
					const made = await createBot(f.data);
					onToken(f.data.display_name, made.token);
				}
				onClose();
			} catch (err) {
				toast.error(err instanceof Error ? err.message : "Couldn't save the bot");
			}
		}
	});
	const { form: data, enhance, submitting } = form;
</script>

<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>{bot ? 'Edit bot' : 'New bot'}</Dialog.Title>
			{#if !bot}
				<Dialog.Description>
					An account for a program you run. It only sees the servers you add it to.
				</Dialog.Description>
			{/if}
		</Dialog.Header>
		<form method="POST" use:enhance class="space-y-4">
			<Form.Field {form} name="display_name">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Name</Form.Label>
						<Input {...props} bind:value={$data.display_name} autocomplete="off" />
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			{#if bot}
				<ImageField label="Picture" value={avatar} onChange={(url) => (avatar = url)} />
			{:else}
				<Form.Field {form} name="username">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>Username</Form.Label>
							<Input {...props} bind:value={$data.username} autocomplete="off" />
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
			{/if}
			<Dialog.Footer>
				<Form.Button disabled={$submitting}>{bot ? 'Save' : 'Create bot'}</Form.Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
