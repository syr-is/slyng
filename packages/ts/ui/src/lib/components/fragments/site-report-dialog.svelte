<script lang="ts">
	// Reports a post or a listed server to the admins of this site.
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Button } from '@slyng/ui/button';
	import { sendSiteReport } from '@slyng/app-core/stores/site-reports.svelte';
	import { ReportCreateSchema, type SiteReportCreate } from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { REPORT_REASONS } from './report-reasons.js';

	const {
		kind,
		did,
		id,
		title,
		onClose
	}: {
		kind: SiteReportCreate['kind'];
		/** Of the post's author. */
		did?: string;
		/** The post's or the server's. */
		id: string;
		/** At the top, such as "Report this post". */
		title: string;
		onClose: () => void;
	} = $props();

	const form = superForm(defaults({ reason: 'spam', details: '' }, zod4(ReportCreateSchema)), {
		SPA: true,
		validators: zod4Client(ReportCreateSchema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			try {
				await sendSiteReport({ kind, did, id, ...f.data, details: f.data.details || undefined });
				toast.success('Thank you. The admins of this site will look at it.');
				onClose();
			} catch (err) {
				toast.error(err instanceof Error ? err.message : "Couldn't send the report");
			}
		}
	});
	const { form: data, enhance, submitting } = form;
</script>

<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>{title}</Dialog.Title>
			<Dialog.Description>
				The admins of this site will see it, and that it came from you. Nobody else is told.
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
							class="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs tap:h-11"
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
				<Button type="button" variant="outline" onclick={onClose}>Cancel</Button>
				<Form.Button disabled={$submitting}>Send report</Form.Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
