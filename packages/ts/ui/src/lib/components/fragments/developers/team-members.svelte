<script lang="ts">
	import { Button } from '@slyng/ui/button';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import { listTeamMembers, removeTeamMember } from '@slyng/app-core/stores/bot-teams';
	import { onIntegrationsChange } from '@slyng/app-core/stores/integrations.svelte';
	import {
		mayHandle,
		mayWithTeam,
		type BotTeamMember,
		type BotTeamView,
		type BotView
	} from '@slyng/types';
	import { onMount } from 'svelte';
	import ConfirmDialog from '../confirm-dialog.svelte';
	import PersonRow from './person-row.svelte';
	import { tellProblem } from './problem';
	import { roleLabel } from './roles';
	import TeamMemberDialog from './team-member-dialog.svelte';

	const { team, bots }: { team: BotTeamView; bots: BotView[] } = $props();

	let members = $state<BotTeamMember[] | null>(null);
	let editing = $state<BotTeamMember | 'new' | null>(null);
	let removing = $state<BotTeamMember | null>(null);
	const me = $derived(getAuth().user?.did);

	async function load() {
		try {
			members = await listTeamMembers(team.id);
		} catch (err) {
			tellProblem(err, "Couldn't load the members");
		}
	}
	onMount(() => {
		void load();
		return onIntegrationsChange(load);
	});

	function hintOf({ role, bots: some, invited, username }: BotTeamMember): string {
		const reach = some && `only ${some.length === 1 ? '1 bot' : `${some.length} bots`}`;
		return [invited ? `Invited as ${roleLabel(role)}` : roleLabel(role), reach, username]
			.filter(Boolean)
			.join(' · ');
	}
</script>

<div class="mb-4 flex items-center justify-between gap-4">
	<h1 class="text-xl font-semibold">Members</h1>
	{#if mayWithTeam(team.role, 'invite')}
		<Button class="h-9" onclick={() => (editing = 'new')}>Invite</Button>
	{/if}
</div>
{#if members}
	<ul class="divide-y divide-border rounded-lg border border-border bg-card">
		{#each members as member (member.did)}
			<PersonRow name={member.name} picture={member.avatar_url} hint={hintOf(member)}>
				{#if mayHandle(team.role, member.role) && member.did !== me}
					<Button
						variant="outline"
						class="h-9"
						aria-label="Change {member.name}"
						onclick={() => (editing = member)}
					>
						Change
					</Button>
					<Button
						variant="destructive"
						class="h-9"
						aria-label="Remove {member.name}"
						onclick={() => (removing = member)}
					>
						Remove
					</Button>
				{/if}
			</PersonRow>
		{/each}
	</ul>
{/if}

{#if editing}
	<TeamMemberDialog
		{team}
		{bots}
		member={editing === 'new' ? null : editing}
		onClose={() => {
			editing = null;
			void load();
		}}
	/>
{/if}

{#if removing}
	{@const { did, name, invited } = removing}
	<ConfirmDialog
		title={invited ? `Take back the invitation of ${name}?` : `Remove ${name} from the team?`}
		text={invited
			? 'They can be invited again.'
			: 'They lose access at once. Sandbox tokens and keys they made stop working. Production ones keep working, and are marked so that you can replace them.'}
		action={invited ? 'Take back' : 'Remove'}
		run={async () => {
			await removeTeamMember(team.id, did);
			await load();
		}}
		onClose={() => (removing = null)}
	/>
{/if}
