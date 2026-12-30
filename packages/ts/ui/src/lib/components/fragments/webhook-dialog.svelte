<script lang="ts">
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Input } from '@slyng/ui/input';
	import { createWebhook, updateWebhook } from '@slyng/app-core/stores/integrations.svelte';
	import { getServerState } from '@slyng/app-core/stores/servers.svelte';
	import { CreateWebhookSchema, type WebhookView } from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import ImageField from './image-field.svelte';

	/** Makes a new webhook, or edits the one given. */
	const {
		serverId,
		webhook,
		onUrl,
		onClose
	}: {
		serverId: string;
		webhook?: WebhookView;
		onUrl: (name: string, url: string) => void;
		onClose: () => void;
	} = $props();

	const serverState = getServerState();
	const channels = $derived(serverState.channels.filter((c) => c.type === 'text'));
	// svelte-ignore state_referenced_locally
	const start = {
		name: webhook?.name ?? '',
		channel_id: webhook?.channel_id ?? channels[0]?.id ?? '',
		avatar_url: webhook?.avatar_url ?? null
	};
	const form = superForm(defaults(start, zod4(CreateWebhookSchema)), {
		SPA: true,
		resetForm: false,
		validators: zod4Client(CreateWebhookSchema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			try {
				if (webhook) await updateWebhook(serverId, webhook.id, f.data);
				else onUrl(f.data.name, (await createWebhook(serverId, f.data)).url);
				onClose();
			} catch (err) {
				toast.error(err instanceof Error ? err.message : "Couldn't save the webhook");
			}
		}
	});
	const { form: data, enhance, submitting } = form;
</script>

<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>{webhook ? 'Edit webhook' : 'New webhook'}</Dialog.Title>
		</Dialog.Header>
		<form method="POST" use:enhance class="space-y-4">
			<Form.Field {form} name="name">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Name</Form.Label>
						<Input {...props} bind:value={$data.name} autocomplete="off" />
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<Form.Field {form} name="channel_id">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Channel</Form.Label>
						<select
							{...props}
							bind:value={$data.channel_id}
							class="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
						>
							{#each channels as channel (channel.id)}
								<option value={channel.id}>#{channel.name}</option>
							{/each}
						</select>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<ImageField
				label="Picture"
				value={$data.avatar_url}
				onChange={(url) => ($data.avatar_url = url)}
			/>
			<Dialog.Footer>
				<Form.Button disabled={$submitting}>{webhook ? 'Save' : 'Create webhook'}</Form.Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
