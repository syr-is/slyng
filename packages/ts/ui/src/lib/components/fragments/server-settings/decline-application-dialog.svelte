<script lang="ts">
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Button } from '@slyng/ui/button';
	import { answerApplication } from '@slyng/app-core/stores/applications.svelte';
	import { ApplicationDecisionSchema, type ServerApplication } from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';

	const {
		application,
		name,
		onClose
	}: { application: ServerApplication; name: string; onClose: () => void } = $props();

	const form = superForm(
		defaults({ action: 'decline', reason: '' }, zod4(ApplicationDecisionSchema)),
		{
			SPA: true,
			dataType: 'json',
			validators: zod4Client(ApplicationDecisionSchema),
			onUpdate: async ({ form: f }) => {
				if (!f.valid) return;
				try {
					await answerApplication(application.server_id, application.id, {
						action: 'decline',
						reason: f.data.reason || undefined
					});
					onClose();
				} catch (err) {
					toast.error(err instanceof Error ? err.message : "Couldn't decline that");
				}
			}
		}
	);
	const { form: data, enhance, submitting } = form;
</script>

<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title class="[overflow-wrap:anywhere]">Decline {name}?</Dialog.Title>
			<Dialog.Description>
				They can apply again after 7 days. They won't be told who declined.
			</Dialog.Description>
		</Dialog.Header>
		<form method="POST" use:enhance class="space-y-4">
			<Form.Field {form} name="reason">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Reason, which they will see (optional)</Form.Label>
						<textarea
							{...props}
							bind:value={$data.reason}
							rows="3"
							maxlength={500}
							class="w-full rounded-lg border border-input bg-background px-3 py-2 text-base shadow-xs focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none sm:text-sm"
						></textarea>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<Dialog.Footer>
				<Button type="button" variant="outline" class="tap:h-11" onclick={onClose}>Cancel</Button>
				<Form.Button variant="destructive" class="tap:h-11" disabled={$submitting}
					>Decline</Form.Button
				>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
