<script lang="ts">
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Button } from '@slyng/ui/button';
	import {
		closeReport,
		sendReport,
		type ReportTarget
	} from '@slyng/app-core/stores/reports.svelte';
	import { ReportCreateSchema } from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { REPORT_REASONS } from './report-reasons.js';

	const { target }: { target: ReportTarget } = $props();

	const form = superForm(defaults({ reason: 'spam', details: '' }, zod4(ReportCreateSchema)), {
		SPA: true,
		validators: zod4Client(ReportCreateSchema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			try {
				await sendReport(target, { ...f.data, details: f.data.details || undefined });
				toast.success('Sent to the moderators');
				closeReport();
			} catch (err) {
				toast.error(err instanceof Error ? err.message : 'Failed to send the report');
			}
		}
	});
	const { form: data, enhance, submitting } = form;
</script>

<Dialog.Root open onOpenChange={(open) => !open && closeReport()}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>Report this {target.kind === 'message' ? 'message' : 'person'}</Dialog.Title>
			<Dialog.Description>
				This server's moderators will see it, and that it came from you. The person you're reporting
				won't be told.
			</Dialog.Description>
		</Dialog.Header>
		<form method="POST" use:enhance class="space-y-4">
			<Form.Field {form} name="reason">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>What's wrong?</Form.Label>
						<select
							{...props}
							bind:value={$data.reason}
							class="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs"
						>
							{#each Object.entries(REPORT_REASONS) as [value, label] (value)}
								<option {value}>{label}</option>
							{/each}
						</select>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<Form.Field {form} name="details">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Anything they should know? (optional)</Form.Label>
						<textarea
							{...props}
							bind:value={$data.details}
							rows="3"
							class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs"
						></textarea>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<Dialog.Footer>
				<Button type="button" variant="outline" onclick={closeReport}>Cancel</Button>
				<Form.Button disabled={$submitting}>Send report</Form.Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
