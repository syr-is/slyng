<script lang="ts">
	import { goto } from '$app/navigation';
	import { Button } from '@slyng/ui/button';
	import * as Form from '@slyng/ui/form';
	import { Input } from '@slyng/ui/input';
	import { deleteTeam, leaveTeam, updateTeam } from '@slyng/app-core/stores/bot-teams';
	import { CreateTeamSchema, mayWithTeam, type BotTeamView } from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import ConfirmDialog from '../confirm-dialog.svelte';
	import { tellProblem } from './problem';
	import SwitchRow from './switch-row.svelte';

	const { team }: { team: BotTeamView } = $props();
	const manages = $derived(mayWithTeam(team.role, 'manage'));
	let asking = $state<'leave' | 'delete' | null>(null);

	async function save(change: Parameters<typeof updateTeam>[1]) {
		try {
			await updateTeam(team.id, change);
			toast.success('Saved');
		} catch (err) {
			tellProblem(err, "Couldn't save that");
		}
	}
	// What someone is typing stays, whatever else changes about the team.
	// svelte-ignore state_referenced_locally
	const form = superForm(defaults({ name: team.name }, zod4(CreateTeamSchema)), {
		id: 'team-name',
		SPA: true,
		resetForm: false,
		validators: zod4Client(CreateTeamSchema),
		onUpdate: async ({ form: f }) => {
			if (f.valid) await save({ name: f.data.name });
		}
	});
	const { form: data, enhance, submitting } = form;
</script>

<h1 class="mb-4 text-xl font-semibold">Settings</h1>
{#if manages}
	<form method="POST" use:enhance class="mb-6">
		<Form.Field {form} name="name">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Name</Form.Label>
					<div class="flex gap-2">
						<Input {...props} bind:value={$data.name} autocomplete="off" />
						<Form.Button disabled={$submitting}>Save</Form.Button>
					</div>
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>
	</form>
	<div class="mb-8 rounded-lg border border-border bg-card px-3">
		<SwitchRow
			label="Show who is in the team"
			hint="On the page where people add a bot of the team. Without it they see only its name."
			checked={team.show_members}
			onChange={(show_members) => save({ show_members })}
		/>
	</div>
{/if}
<div class="flex flex-wrap gap-2">
	<Button variant="outline" onclick={() => (asking = 'leave')}>Leave team</Button>
	{#if manages}
		<Button variant="destructive" disabled={team.bots > 0} onclick={() => (asking = 'delete')}>
			Delete team
		</Button>
	{/if}
</div>
{#if manages && team.bots}
	<p class="mt-2 text-xs text-muted-foreground">
		To delete the team, move or delete its {team.bots === 1 ? 'bot' : `${team.bots} bots`} first.
	</p>
{/if}

{#if asking}
	{@const leaving = asking === 'leave'}
	<ConfirmDialog
		title="{leaving ? 'Leave' : 'Delete'} {team.name}?"
		text={leaving
			? 'You lose access to its bots at once. Sandbox tokens and keys you made stop working.'
			: 'Its activity list goes too.'}
		action={leaving ? 'Leave' : 'Delete'}
		run={async () => {
			await (leaving ? leaveTeam : deleteTeam)(team.id);
			await goto('/developers');
		}}
		onClose={() => (asking = null)}
	/>
{/if}
