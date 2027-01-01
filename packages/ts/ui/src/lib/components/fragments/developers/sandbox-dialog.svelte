<script lang="ts">
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Input } from '@slyng/ui/input';
	import { createSandbox } from '@slyng/app-core/stores/sandboxes';
	import { CreateSandboxSchema } from '@slyng/types';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { tellProblem } from './problem';

	const {
		production,
		onCreated,
		onClose
	}: {
		production: string;
		onCreated: (did: string) => void;
		onClose: () => void;
	} = $props();

	const schema = CreateSandboxSchema.pick({ name: true });
	const form = superForm(defaults(zod4(schema)), {
		id: 'new-sandbox',
		SPA: true,
		resetForm: false,
		// It would stop the way to the page of the new one.
		invalidateAll: false,
		validators: zod4Client(schema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			try {
				const { did } = await createSandbox(production, f.data);
				onClose();
				onCreated(did);
			} catch (err) {
				tellProblem(err, "Couldn't make the sandbox");
			}
		}
	});
	const { form: data, enhance, submitting } = form;
</script>

<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>New sandbox</Dialog.Title>
			<Dialog.Description>
				A bot of its own to try things out, with its own tokens, key, commands and servers. Only
				you, your team and testers you pick can use it.
			</Dialog.Description>
		</Dialog.Header>
		<form method="POST" use:enhance class="space-y-4">
			<Form.Field {form} name="name">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Name</Form.Label>
						<Input {...props} bind:value={$data.name} placeholder="Staging" autocomplete="off" />
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<Dialog.Footer>
				<Form.Button disabled={$submitting}>Make sandbox</Form.Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
