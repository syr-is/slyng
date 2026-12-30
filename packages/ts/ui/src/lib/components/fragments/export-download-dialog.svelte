<script lang="ts">
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Button } from '@slyng/ui/button';
	import { Input } from '@slyng/ui/input';
	import { SecondFactorCancelled } from '@slyng/app-core/second-factor';
	import { downloadExport } from '@slyng/app-core/upload/identity-migration';
	import { PasswordConfirmSchema } from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';

	let { open = $bindable(false) }: { open?: boolean } = $props();

	const form = superForm(defaults(zod4(PasswordConfirmSchema)), {
		id: 'export-download',
		SPA: true,
		resetForm: true,
		validators: zod4Client(PasswordConfirmSchema),
		onUpdate: async ({ form: f, cancel }) => {
			if (!f.valid) return;
			try {
				await downloadExport(f.data.password);
				open = false;
				toast.success('Your download has started');
			} catch (err) {
				cancel();
				if (err instanceof SecondFactorCancelled) return;
				toast.error(err instanceof Error ? err.message : 'Download failed');
			}
		}
	});
	const { form: data, enhance, submitting } = form;
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="max-w-sm">
		<Dialog.Header>
			<Dialog.Title>Download your export</Dialog.Title>
			<Dialog.Description>
				Your password is used once, to sign the file with your key. It isn't stored.
			</Dialog.Description>
		</Dialog.Header>
		<form method="POST" use:enhance class="space-y-4">
			<Form.Field {form} name="password">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Password</Form.Label>
						<Input
							{...props}
							type="password"
							autocomplete="current-password"
							bind:value={$data.password}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<Dialog.Footer>
				<Button type="button" variant="outline" onclick={() => (open = false)}>Cancel</Button>
				<Form.Button disabled={$submitting}>
					{$submitting ? 'Signing…' : 'Download'}
				</Form.Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
