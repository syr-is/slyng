<script lang="ts">
	// Applying to join a server: its questions, or only a button if it has none.
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Button } from '@slyng/ui/button';
	import { sendApplication } from '@slyng/app-core/stores/applications.svelte';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { z } from 'zod';

	const {
		serverId,
		serverName,
		questions,
		inviteCode,
		onSent,
		onClose
	}: {
		serverId: string;
		serverName: string;
		questions: string[];
		/** What they came with. Needed where the server isn't on the public list. */
		inviteCode?: string;
		onSent?: () => void;
		onClose: () => void;
	} = $props();

	const Schema = z.object({
		answers: z.array(
			z.string().trim().min(1, 'Write an answer').max(1000, 'Use up to 1000 characters')
		)
	});
	// svelte-ignore state_referenced_locally
	const form = superForm(defaults({ answers: questions.map(() => '') }, zod4(Schema)), {
		SPA: true,
		dataType: 'json',
		validators: zod4Client(Schema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			try {
				await sendApplication(serverId, { answers: f.data.answers, invite_code: inviteCode });
				toast.success('Your application is on its way');
				onSent?.();
				onClose();
			} catch (err) {
				toast.error(err instanceof Error ? err.message : "Couldn't send your application");
			}
		}
	});
	const { form: data, errors, enhance, submitting } = form;
	const id = $props.id();
</script>

<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
	<Dialog.Content class="max-h-[90dvh] overflow-y-auto sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title class="[overflow-wrap:anywhere]">Apply to join {serverName}</Dialog.Title>
			<Dialog.Description>
				The people who run this server read every application. You'll hear from us when they answer.
			</Dialog.Description>
		</Dialog.Header>
		<form method="POST" use:enhance class="space-y-4">
			{#each questions as question, i (i)}
				{@const problem = $errors.answers?.[i]}
				<div class="space-y-2">
					<label for="{id}-{i}" class="block text-sm font-medium [overflow-wrap:anywhere]">
						{question}
					</label>
					<textarea
						id="{id}-{i}"
						bind:value={$data.answers[i]}
						rows="3"
						maxlength={1000}
						aria-invalid={problem ? 'true' : undefined}
						aria-describedby={problem ? `${id}-${i}-problem` : undefined}
						class="w-full rounded-lg border border-input bg-background px-3 py-2 text-base shadow-xs focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none sm:text-sm"
					></textarea>
					{#if problem}
						<p id="{id}-{i}-problem" class="text-sm text-destructive">{problem}</p>
					{/if}
				</div>
			{/each}
			<Dialog.Footer>
				<Button type="button" variant="outline" class="tap:h-11" onclick={onClose}>Cancel</Button>
				<Form.Button class="tap:h-11" disabled={$submitting}>Send application</Form.Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
