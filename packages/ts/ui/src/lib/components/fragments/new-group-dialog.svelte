<script lang="ts">
	import { goto } from '$app/navigation';
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Input } from '@slyng/ui/input';
	import { createGroup } from '@slyng/app-core/stores/conversations.svelte';
	import { CreateGroupSchema, GROUP_LIMIT } from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import FriendPicker from './friend-picker.svelte';

	const { onClose }: { onClose: () => void } = $props();

	const form = superForm(defaults(zod4(CreateGroupSchema)), {
		SPA: true,
		dataType: 'json',
		// Its refresh afterwards would cancel going to the new group.
		invalidateAll: false,
		validators: zod4Client(CreateGroupSchema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			try {
				const id = await createGroup(f.data);
				onClose();
				void goto(`/channels/@me/${id}`);
			} catch (err) {
				toast.error(err instanceof Error ? err.message : "Couldn't start the group");
			}
		}
	});
	const { form: data, enhance, submitting } = form;

	const toggle = (did: string) => {
		const picked = $data.user_ids;
		$data.user_ids = picked.includes(did) ? picked.filter((d) => d !== did) : [...picked, did];
	};
</script>

<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>New group</Dialog.Title>
			<Dialog.Description>
				Pick friends to talk to together. Up to {GROUP_LIMIT} people, you included.
			</Dialog.Description>
		</Dialog.Header>
		<form method="POST" use:enhance class="space-y-4">
			<Form.Field {form} name="name">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Name (optional)</Form.Label>
						<Input {...props} bind:value={$data.name} autocomplete="off" />
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<div class="space-y-2">
				<FriendPicker empty="You need at least one friend on Slyng to start a group.">
					{#snippet action(did, name)}
						<input
							type="checkbox"
							aria-label={name}
							checked={$data.user_ids.includes(did)}
							disabled={!$data.user_ids.includes(did) && $data.user_ids.length >= GROUP_LIMIT - 1}
							onchange={() => toggle(did)}
							class="h-4 w-4 shrink-0 cursor-pointer accent-primary"
						/>
					{/snippet}
				</FriendPicker>
			</div>
			<Dialog.Footer>
				<Form.Button disabled={$submitting || !$data.user_ids.length}>Start group</Form.Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
