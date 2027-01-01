<script lang="ts">
	// Inviting somebody, or changing what somebody in the team may do.
	import * as Dialog from '@slyng/ui/dialog';
	import * as Form from '@slyng/ui/form';
	import { Input } from '@slyng/ui/input';
	import { inviteToTeam, updateTeamMember } from '@slyng/app-core/stores/bot-teams';
	import {
		InviteToTeamSchema,
		mayHandle,
		type BotRole,
		type BotTeamMember,
		type BotTeamView,
		type BotView
	} from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { z } from 'zod';
	import { tellProblem } from './problem';
	import { ROLES } from './roles';
	import SwitchRow from './switch-row.svelte';

	const {
		team,
		member,
		bots,
		onClose
	}: {
		team: BotTeamView;
		/** Null to invite someone. */
		member: BotTeamMember | null;
		/** Of the team. */
		bots: BotView[];
		onClose: () => void;
	} = $props();

	// svelte-ignore state_referenced_locally
	const editing = member;
	const schema = InviteToTeamSchema.omit({ confirm: true }).extend({
		username: editing ? z.string() : InviteToTeamSchema.shape.username
	});
	const start = {
		username: editing?.username ?? '',
		role: (editing?.role ?? 'developer') as BotRole,
		bots: editing?.bots ?? null
	};
	const form = superForm(defaults(start, zod4(schema)), {
		id: 'team-member',
		SPA: true,
		dataType: 'json',
		resetForm: false,
		validators: zod4Client(schema),
		onUpdate: async ({ form: f }) => {
			if (!f.valid) return;
			const { username, role } = f.data;
			const some = role === 'owner' ? null : f.data.bots;
			try {
				if (editing) await updateTeamMember(team.id, editing.did, { role, bots: some });
				else await inviteToTeam(team.id, { username, role, bots: some });
				toast.success(editing ? 'Saved' : 'Invited');
				onClose();
			} catch (err) {
				tellProblem(err, "That didn't work");
			}
		}
	});
	const { form: data, enhance, submitting } = form;
	const roles = $derived(ROLES.filter(({ id }) => mayHandle(team.role, id)));

	function toggle(did: string, on: boolean) {
		const others = ($data.bots ?? []).filter((one) => one !== did);
		$data.bots = on ? [...others, did] : others;
	}
</script>

<Dialog.Root open onOpenChange={(open) => !open && onClose()}>
	<Dialog.Content class="max-h-[90dvh] overflow-y-auto sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>{editing ? editing.name : 'Invite someone'}</Dialog.Title>
			<Dialog.Description>
				{editing
					? 'A change counts at once, also in pages they have open.'
					: 'Somebody with an account on this site. They join once they accept.'}
			</Dialog.Description>
		</Dialog.Header>
		<form method="POST" use:enhance class="space-y-4">
			{#if !editing}
				<Form.Field {form} name="username">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>Username</Form.Label>
							<Input
								{...props}
								bind:value={$data.username}
								autocomplete="off"
								autocapitalize="off"
							/>
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
			{/if}
			<fieldset class="space-y-2">
				<legend class="mb-2 text-sm font-medium">Role</legend>
				{#each roles as role (role.id)}
					<label
						class="flex items-start gap-3 rounded-lg border border-border p-3 has-checked:border-primary"
					>
						<input
							type="radio"
							name="role"
							value={role.id}
							bind:group={$data.role}
							class="mt-0.5 h-4 w-4 accent-primary"
						/>
						<span class="min-w-0">
							<span class="block text-sm font-medium">{role.label}</span>
							<span class="block text-xs text-muted-foreground">{role.hint}</span>
						</span>
					</label>
				{/each}
			</fieldset>
			{#if bots.length && $data.role !== 'owner'}
				<Form.Field {form} name="bots">
					<div class="rounded-lg border border-border px-3">
						<SwitchRow
							label="Only some of the bots"
							checked={$data.bots !== null}
							onChange={(on) => ($data.bots = on ? [] : null)}
						/>
						{#if $data.bots}
							{#each bots as bot (bot.did)}
								<SwitchRow
									label={bot.display_name}
									checked={$data.bots.includes(bot.did)}
									onChange={(on) => toggle(bot.did, on)}
								/>
							{/each}
						{/if}
					</div>
				</Form.Field>
			{/if}
			<Dialog.Footer>
				<Form.Button disabled={$submitting || $data.bots?.length === 0}>
					{editing ? 'Save' : 'Invite'}
				</Form.Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
