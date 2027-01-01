<script lang="ts">
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Input } from '@slyng/ui/input';
	import { createTeam } from '@slyng/app-core/stores/bot-teams';
	import { CreateTeamSchema, type BotTeamView } from '@slyng/types';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { tellProblem } from './problem';

	const { onCreated, onClose }: { onCreated: (team: BotTeamView) => void; onClose: () => void } =
		$props();

	const form = superForm(defaults(zod4(CreateTeamSchema)), {
		id: 'new-team',
		SPA: true,
		resetForm: false,
		// It would stop the way to the page of the new team.
		invalidateAll: false,
		validators: zod4Client(CreateTeamSchema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			try {
				const team = await createTeam(f.data.name);
				onClose();
				onCreated(team);
			} catch (err) {
				tellProblem(err, "Couldn't make the team");
			}
		}
	});
	const { form: data, enhance, submitting } = form;
</script>

<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>New team</Dialog.Title>
			<Dialog.Description>
				Own bots together with other people on this site. You decide what each of them may do.
			</Dialog.Description>
		</Dialog.Header>
		<form method="POST" use:enhance class="space-y-4">
			<Form.Field {form} name="name">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Name</Form.Label>
						<Input {...props} bind:value={$data.name} autocomplete="off" />
					{/snippet}
				</Form.Control>
				<Form.Description>People who add a bot of the team see it as its maker.</Form.Description>
				<Form.FieldErrors />
			</Form.Field>
			<Dialog.Footer>
				<Form.Button disabled={$submitting}>Make team</Form.Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
