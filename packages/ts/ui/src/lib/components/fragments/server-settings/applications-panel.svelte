<script lang="ts">
	import { Button } from '@slyng/ui/button';
	import {
		answerApplication,
		getApplications,
		listApplications
	} from '@slyng/app-core/stores/applications.svelte';
	import { getMembers } from '@slyng/app-core/stores/members.svelte';
	import {
		displayName,
		federatedHandle,
		resolveProfile
	} from '@slyng/app-core/stores/profiles.svelte';
	import type { ApplicationStatus, ServerApplication } from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import PaginatedTable from '../paginated-table.svelte';
	import DeclineApplicationDialog from './decline-application-dialog.svelte';

	const { serverId }: { serverId: string } = $props();

	const applications = getApplications();
	const members = getMembers();
	const STATUS: Record<ApplicationStatus, string> = {
		open: 'Waiting',
		accepted: 'Accepted',
		declined: 'Declined',
		withdrawn: 'Withdrawn'
	};
	let status = $state<ApplicationStatus>('open');
	let declining = $state<ServerApplication | null>(null);
	let busy = $state<string | null>(null);

	const nameOf = (did: string, instance?: string) =>
		displayName(
			resolveProfile(
				did,
				instance ?? members.list.find((m) => m.user_id === did)?.syr_instance_url
			),
			did
		);
	const applicant = (row: ServerApplication) => nameOf(row.user_id, row.syr_instance_url);

	async function accept(row: ServerApplication) {
		busy = row.id;
		try {
			await answerApplication(serverId, row.id, { action: 'accept' });
			toast.success(`${applicant(row)} is in`);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't accept that");
		}
		busy = null;
	}
</script>

<div class="mb-3 flex flex-wrap gap-2" role="group" aria-label="Which applications">
	{#each Object.entries(STATUS) as [value, label] (value)}
		<Button
			variant={status === value ? 'default' : 'outline'}
			class="h-9 rounded-full tap:h-11"
			aria-pressed={status === value}
			onclick={() => (status = value as ApplicationStatus)}>{label}</Button
		>
	{/each}
</div>

{#key status}
	<PaginatedTable
		columns={[
			{ key: 'what', label: 'Application' },
			{ key: 'created_at', label: 'When', sortable: true, class: 'whitespace-nowrap align-top' }
		]}
		load={({ limit, offset, order }) =>
			listApplications(serverId, { limit, offset, order, status })}
		refreshSignal={applications.revision}
		rowKey={(row: ServerApplication) => row.id}
		searchable={false}
		initialSort={{ field: 'created_at', order: status === 'open' ? 'asc' : 'desc' }}
		emptyLabel={status === 'open' ? 'Nobody is waiting' : 'No applications'}
	>
		{#snippet cell(row: ServerApplication, key: string)}
			{#if key === 'what'}
				<div class="min-w-0 space-y-2 text-sm whitespace-normal [overflow-wrap:anywhere]">
					<p>
						<span class="font-medium">{applicant(row)}</span>
						<span class="text-xs text-muted-foreground">
							{federatedHandle(resolveProfile(row.user_id, row.syr_instance_url), row.user_id)}
						</span>
					</p>
					{#each row.answers as { question, answer }, i (i)}
						<div class="rounded-lg bg-muted px-3 py-2">
							<p class="text-xs text-muted-foreground">{question}</p>
							<p class="whitespace-pre-wrap">{answer}</p>
						</div>
					{/each}
					{#if row.status === 'open'}
						<div class="flex flex-wrap gap-2">
							<Button
								class="h-9 tap:h-11"
								disabled={busy === row.id}
								aria-label="Accept {applicant(row)}"
								onclick={() => accept(row)}>Accept</Button
							>
							<Button
								variant="outline"
								class="h-9 tap:h-11"
								disabled={busy === row.id}
								aria-label="Decline {applicant(row)}"
								onclick={() => (declining = row)}>Decline</Button
							>
						</div>
					{:else}
						<p class="text-xs text-muted-foreground">
							{STATUS[row.status]}{#if row.decided_by}{' '}by {nameOf(row.decided_by)}{/if}
						</p>
						{#if row.reason}<p>Reason: {row.reason}</p>{/if}
					{/if}
				</div>
			{:else}
				<span class="text-xs text-muted-foreground">
					{new Date(row.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
				</span>
			{/if}
		{/snippet}
	</PaginatedTable>
{/key}

{#if declining}
	<DeclineApplicationDialog
		application={declining}
		name={applicant(declining)}
		onClose={() => (declining = null)}
	/>
{/if}
