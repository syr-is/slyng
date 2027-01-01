<script lang="ts">
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Button } from '@slyng/ui/button';
	import { Input } from '@slyng/ui/input';
	import { createPoll } from '@slyng/app-core/polls';
	import { MAX_POLL_OPTIONS, PollCreateSchema } from '@slyng/types';
	import { Plus, X } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';

	const {
		serverId,
		channelId,
		onClose
	}: { serverId?: string; channelId: string; onClose: () => void } = $props();

	const DURATIONS = [
		{ label: '1 hour', hours: 1 },
		{ label: '8 hours', hours: 8 },
		{ label: '1 day', hours: 24 },
		{ label: '3 days', hours: 72 },
		{ label: '1 week', hours: 168 },
		{ label: '4 weeks', hours: 672 }
	];

	const form = superForm(
		defaults(
			{ question: '', options: ['', ''], multiple: false, anonymous: false, hours: 24 },
			zod4(PollCreateSchema)
		),
		{
			SPA: true,
			dataType: 'json',
			validators: zod4Client(PollCreateSchema),
			onUpdate: async ({ form: f }) => {
				if (!f.valid) return;
				try {
					await createPoll({ server: serverId, channel: channelId }, f.data);
					onClose();
				} catch (err) {
					toast.error(err instanceof Error ? err.message : 'Failed to post the poll');
				}
			}
		}
	);
	const { form: data, errors, enhance, submitting } = form;

	const removeOption = (index: number) =>
		($data.options = $data.options.filter((_, i) => i !== index));
</script>

<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
	<Dialog.Content class="max-h-[90dvh] overflow-y-auto sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>Create a poll</Dialog.Title>
		</Dialog.Header>
		<form method="POST" use:enhance class="space-y-4">
			<Form.Field {form} name="question">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Question</Form.Label>
						<Input {...props} bind:value={$data.question} maxlength={300} />
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>

			<fieldset class="space-y-2">
				<legend class="mb-2 text-sm font-medium">Options</legend>
				{#each $data.options as _, i (i)}
					<div class="flex items-center gap-2">
						<Input
							bind:value={$data.options[i]}
							aria-label="Option {i + 1}"
							aria-invalid={$errors.options?.[i] ? 'true' : undefined}
							maxlength={100}
						/>
						{#if $data.options.length > 2}
							<Button
								type="button"
								variant="ghost"
								size="icon"
								onclick={() => removeOption(i)}
								aria-label="Remove option {i + 1}"
							>
								<X class="h-4 w-4" />
							</Button>
						{/if}
					</div>
					{#if $errors.options?.[i]}
						<p class="text-sm text-destructive">{$errors.options[i]}</p>
					{/if}
				{/each}
				{#if $errors.options?._errors}
					<p class="text-sm text-destructive">{$errors.options._errors[0]}</p>
				{/if}
				{#if $data.options.length < MAX_POLL_OPTIONS}
					<Button
						type="button"
						variant="outline"
						size="sm"
						onclick={() => ($data.options = [...$data.options, ''])}
					>
						<Plus class="mr-1.5 h-4 w-4" /> Add option
					</Button>
				{/if}
			</fieldset>

			<Form.Field {form} name="hours">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Open for</Form.Label>
						<select
							{...props}
							bind:value={$data.hours}
							class="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs"
						>
							{#each DURATIONS as d (d.hours)}
								<option value={d.hours}>{d.label}</option>
							{/each}
						</select>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>

			<div class="space-y-2">
				<label class="flex items-center gap-2 text-sm">
					<input type="checkbox" bind:checked={$data.multiple} class="accent-primary" />
					Let people pick more than one
				</label>
				<label class="flex items-start gap-2 text-sm">
					<input type="checkbox" bind:checked={$data.anonymous} class="mt-1 accent-primary" />
					<span>
						Anonymous
						<span class="block text-xs text-muted-foreground">
							Nobody in the app can see who picked what. Whoever runs this server still could.
						</span>
					</span>
				</label>
			</div>

			<Dialog.Footer>
				<Button type="button" variant="outline" onclick={onClose}>Cancel</Button>
				<Form.Button disabled={$submitting}>Post poll</Form.Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
