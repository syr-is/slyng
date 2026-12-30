<script lang="ts">
	import { goto } from '$app/navigation';
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Input } from '@slyng/ui/input';
	import { startThread, updateThread } from '@slyng/app-core/stores/threads.svelte';
	import { CreateThreadSchema } from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';

	/** Names a new thread, or renames one. */
	const {
		target,
		onClose
	}: {
		target:
			| { messageId: string; channelId: string; href: (threadId: string) => string }
			| { threadId: string; name: string };
		onClose: () => void;
	} = $props();

	const NameSchema = CreateThreadSchema.pick({ name: true });
	// svelte-ignore state_referenced_locally
	const start = { name: 'name' in target ? target.name : '' };
	const form = superForm(defaults(start, zod4(NameSchema)), {
		SPA: true,
		// Its refresh afterwards would cancel going to the new thread.
		invalidateAll: false,
		validators: zod4Client(NameSchema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			try {
				if ('threadId' in target) {
					await updateThread(target.threadId, f.data);
					onClose();
				} else {
					const { channelId, messageId, href } = target;
					const thread = await startThread(channelId, { ...f.data, message_id: messageId });
					onClose();
					void goto(href(thread.id));
				}
			} catch (err) {
				toast.error(err instanceof Error ? err.message : "Couldn't save the thread");
			}
		}
	});
	const { form: data, enhance, submitting } = form;
</script>

<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>{'threadId' in target ? 'Rename thread' : 'Start a thread'}</Dialog.Title>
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
			<Dialog.Footer>
				<Form.Button disabled={$submitting}>
					{'threadId' in target ? 'Save' : 'Start thread'}
				</Form.Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
