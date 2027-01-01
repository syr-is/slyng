<script lang="ts">
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Input } from '@slyng/ui/input';
	import { createSandbox } from '@slyng/app-core/stores/sandboxes';
	import { CreateSandboxSchema, type BotView } from '@slyng/types';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { tellProblem } from './problem';

	const {
		bot,
		production,
		onCreated,
		onClose
	}: {
		/** The side of it that is open. */
		bot: BotView;
		production: string;
		onCreated: (did: string) => void;
		onClose: () => void;
	} = $props();

	const schema = CreateSandboxSchema.pick({ name: true, copy_from: true });
	// svelte-ignore state_referenced_locally
	const start = { name: '', copy_from: bot.did };
	const form = superForm(defaults(start, zod4(schema)), {
		id: 'new-sandbox',
		SPA: true,
		resetForm: false,
		// It would stop the way to the page of the new one.
		invalidateAll: false,
		validators: zod4Client(schema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			try {
				const { did } = await createSandbox(production, {
					name: f.data.name,
					...(f.data.copy_from && { copy_from: f.data.copy_from })
				});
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
			<Form.Field {form} name="copy_from">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Start with</Form.Label>
						<select
							{...props}
							value={$data.copy_from ?? ''}
							onchange={(e) => ($data.copy_from = e.currentTarget.value || undefined)}
							class="flex h-11 w-full rounded-md border border-input bg-background px-3 text-base shadow-xs md:text-sm"
						>
							<option value={production}>The settings of Production</option>
							{#each bot.sandboxes ?? [] as one (one.did)}
								<option value={one.did}>The settings of {one.name}</option>
							{/each}
							<option value="">Nothing</option>
						</select>
					{/snippet}
				</Form.Control>
				<Form.Description>Never its tokens, key or secrets.</Form.Description>
			</Form.Field>
			<Dialog.Footer>
				<Form.Button disabled={$submitting}>Make sandbox</Form.Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
