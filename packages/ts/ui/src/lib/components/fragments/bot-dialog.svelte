<script lang="ts">
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Input } from '@slyng/ui/input';
	import { createBot } from '@slyng/app-core/stores/integrations.svelte';
	import { CreateBotSchema, type BotTeamView, type BotView } from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';

	const {
		teams = [],
		onCreated,
		onClose
	}: {
		/** That a bot can be made for. */
		teams?: BotTeamView[];
		onCreated: (bot: BotView, token: string) => void;
		onClose: () => void;
	} = $props();
	let team = $state('');

	const form = superForm(defaults(zod4(CreateBotSchema)), {
		SPA: true,
		resetForm: false,
		validators: zod4Client(CreateBotSchema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			try {
				const { bot, token } = await createBot({ ...f.data, team_id: team || undefined });
				onClose();
				onCreated(bot, token);
			} catch (err) {
				toast.error(err instanceof Error ? err.message : "Couldn't create the bot");
			}
		}
	});
	const { form: data, enhance, submitting } = form;
</script>

<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>New bot</Dialog.Title>
			<Dialog.Description>
				An account for a program you run. It only sees the servers it is added to.
			</Dialog.Description>
		</Dialog.Header>
		<form method="POST" use:enhance class="space-y-4">
			<Form.Field {form} name="display_name">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Name</Form.Label>
						<Input {...props} bind:value={$data.display_name} autocomplete="off" />
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<Form.Field {form} name="username">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Username</Form.Label>
						<Input {...props} bind:value={$data.username} autocomplete="off" />
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			{#if teams.length}
				<label class="block space-y-2">
					<span class="block text-sm font-medium">Belongs to</span>
					<select
						bind:value={team}
						class="flex h-10 w-full rounded-md border border-input bg-background px-3 text-base shadow-xs md:text-sm"
					>
						<option value="">You</option>
						{#each teams as one (one.id)}<option value={one.id}>{one.name}</option>{/each}
					</select>
				</label>
			{/if}
			<Dialog.Footer>
				<Form.Button disabled={$submitting}>Create bot</Form.Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
