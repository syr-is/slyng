<script lang="ts">
	import * as Sheet from '@slyng/ui/sheet';
	import { Button } from '@slyng/ui/button';
	import { goto } from '$app/navigation';
	import { getMembers } from '@slyng/app-core/stores/members.svelte';
	import { openModeration } from '@slyng/app-core/stores/moderation-target.svelte';
	import { displayName, resolveProfile } from '@slyng/app-core/stores/profiles.svelte';
	import { getReports, listReports, markReport } from '@slyng/app-core/stores/reports.svelte';
	import type { Report, ReportClose, ReportStatus } from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import PaginatedTable from './paginated-table.svelte';
	import { REPORT_REASONS } from './report-reasons.js';

	const { serverId, onClose }: { serverId: string; onClose: () => void } = $props();

	const reports = getReports();
	const members = getMembers();

	const columns = [
		{ key: 'what', label: 'Report' },
		{ key: 'created_at', label: 'When', sortable: true, class: 'whitespace-nowrap' }
	];
	const filters = [
		{
			key: 'status',
			kind: 'select' as const,
			label: 'Status',
			placeholder: 'Any status',
			options: [
				{ value: 'open', label: 'Open' },
				{ value: 'resolved', label: 'Resolved' },
				{ value: 'dismissed', label: 'Dismissed' }
			]
		}
	];

	const instanceOf = (did: string) => members.list.find((m) => m.user_id === did)?.syr_instance_url;
	const nameOf = (did: string) => displayName(resolveProfile(did, instanceOf(did)), did);

	async function close(report: Report, status: ReportClose['status']) {
		try {
			await markReport(serverId, report.id, { status });
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Failed to update the report');
		}
	}

	function showMessage(report: Report) {
		if (!report.channel_id || !report.message_id) return;
		onClose();
		goto(
			`/channels/${encodeURIComponent(serverId)}/${encodeURIComponent(report.channel_id)}?jump=${encodeURIComponent(report.message_id)}`
		);
	}

	function moderate(report: Report) {
		onClose();
		openModeration(report.target_user_id, instanceOf(report.target_user_id));
	}
</script>

<Sheet.Root open onOpenChange={(open) => !open && onClose()}>
	<Sheet.Content
		side="right"
		class="flex w-full flex-col gap-0 p-0 pt-[var(--slyng-sai-top,env(safe-area-inset-top,0px))] pb-[var(--slyng-sai-bottom,env(safe-area-inset-bottom,0px))] sm:max-w-2xl"
	>
		<Sheet.Header class="border-b border-border p-4">
			<Sheet.Title>Reports</Sheet.Title>
			<Sheet.Description>What members have asked moderators to look at.</Sheet.Description>
		</Sheet.Header>
		<div class="min-h-0 flex-1 overflow-y-auto p-4">
			<PaginatedTable
				{columns}
				{filters}
				load={(p) =>
					listReports(serverId, {
						limit: p.limit,
						offset: p.offset,
						order: p.order,
						q: p.q,
						status: p.filters.status as ReportStatus | undefined
					})}
				refreshSignal={reports.revision}
				rowKey={(r: Report) => r.id}
				searchPlaceholder="Search reports"
				initialSort={{ field: 'created_at', order: 'desc' }}
				emptyLabel="No reports"
			>
				{#snippet cell(row: Report, key: string)}
					{#if key === 'what'}
						<div class="min-w-0 space-y-1 whitespace-normal text-sm">
							<p>
								<span class="font-medium">{nameOf(row.target_user_id)}</span>
								<span class="text-muted-foreground">· {REPORT_REASONS[row.reason]}</span>
							</p>
							{#if row.message_id}
								<p class="line-clamp-3 break-words rounded-md bg-muted px-2 py-1">
									{row.content || 'A message with no text'}
								</p>
							{/if}
							{#if row.details}<p class="break-words">{row.details}</p>{/if}
							<p class="text-xs text-muted-foreground">Reported by {nameOf(row.reporter_id)}</p>
							<div class="flex flex-wrap gap-2 pt-1">
								{#if row.status === 'open'}
									<Button size="sm" onclick={() => close(row, 'resolved')}>Resolve</Button>
									<Button size="sm" variant="outline" onclick={() => close(row, 'dismissed')}>
										Dismiss
									</Button>
								{:else}
									<span class="self-center text-xs text-muted-foreground">
										{row.status === 'resolved' ? 'Resolved' : 'Dismissed'}{#if row.closed_by}{' '}by
											{nameOf(row.closed_by)}{/if}
									</span>
								{/if}
								{#if row.message_id}
									<Button size="sm" variant="ghost" onclick={() => showMessage(row)}>
										Show message
									</Button>
								{/if}
								<Button size="sm" variant="ghost" onclick={() => moderate(row)}>
									Moderate person
								</Button>
							</div>
						</div>
					{:else}
						<span class="text-xs text-muted-foreground">
							{new Date(row.created_at).toLocaleString([], {
								dateStyle: 'medium',
								timeStyle: 'short'
							})}
						</span>
					{/if}
				{/snippet}
			</PaginatedTable>
		</div>
	</Sheet.Content>
</Sheet.Root>
