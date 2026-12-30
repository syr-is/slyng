<script lang="ts">
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Button } from '@slyng/ui/button';
	import { Input } from '@slyng/ui/input';
	import { idpJson } from '@slyng/app-core/idp-fetch';
	import { TimeoutMemberSchema } from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';

	const {
		serverId,
		userId,
		name,
		onClose
	}: { serverId: string; userId: string; name: string; onClose: () => void } = $props();

	const DURATIONS = [
		{ label: '1 minute', seconds: 60 },
		{ label: '10 minutes', seconds: 600 },
		{ label: '1 hour', seconds: 3600 },
		{ label: '1 day', seconds: 86400 },
		{ label: '1 week', seconds: 604800 },
		{ label: '4 weeks', seconds: 2419200 }
	];

	const form = superForm(defaults({ seconds: 600, reason: '' }, zod4(TimeoutMemberSchema)), {
		SPA: true,
		validators: zod4Client(TimeoutMemberSchema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			try {
				await idpJson(
					`/servers/${encodeURIComponent(serverId)}/members/${encodeURIComponent(userId)}/timeout`,
					{
						method: 'PUT',
						body: JSON.stringify({ ...f.data, reason: f.data.reason || undefined })
					}
				);
				toast.success(`${name} is timed out`);
				onClose();
			} catch (err) {
				toast.error(err instanceof Error ? err.message : 'Failed to time out');
			}
		}
	});
	const { form: data, enhance, submitting } = form;
</script>

<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>Time out {name}</Dialog.Title>
			<Dialog.Description>
				They can still read, but can't post, react or join calls until it ends.
			</Dialog.Description>
		</Dialog.Header>
		<form method="POST" use:enhance class="space-y-4">
			<Form.Field {form} name="seconds">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>For</Form.Label>
						<select
							{...props}
							bind:value={$data.seconds}
							class="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs"
						>
							{#each DURATIONS as d (d.seconds)}
								<option value={d.seconds}>{d.label}</option>
							{/each}
						</select>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<Form.Field {form} name="reason">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Reason (optional)</Form.Label>
						<Input {...props} bind:value={$data.reason} />
					{/snippet}
				</Form.Control>
				<Form.Description>Kept in the audit log.</Form.Description>
				<Form.FieldErrors />
			</Form.Field>
			<Dialog.Footer>
				<Button type="button" variant="outline" onclick={onClose}>Cancel</Button>
				<Form.Button disabled={$submitting}>Time out</Form.Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
