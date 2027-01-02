<script lang="ts">
	// For admins of the site: posts and listed servers that people reported.
	import { Button } from '@slyng/ui/button';
	import { setPostHidden } from '@slyng/app-core/stores/feed.svelte';
	import { displayName, resolveProfile } from '@slyng/app-core/stores/profiles.svelte';
	import {
		closeSiteReport,
		getSiteReports,
		listSiteReports
	} from '@slyng/app-core/stores/site-reports.svelte';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import type { ReportStatus, SiteReport } from '@slyng/types';
	import { toast } from 'svelte-sonner';
	import PaginatedTable from '../paginated-table.svelte';
	import { REPORT_REASONS } from '../report-reasons.js';

	const auth = getAuth();
	const reports = getSiteReports();
	let refresh = $state(0);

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

	// Admins have their account here, as do the authors of posts on this site.
	const nameOf = (did: string) =>
		displayName(resolveProfile(did, auth.identity?.syr_instance_url), did);

	async function act(work: Promise<unknown>, done?: string) {
		try {
			await work;
			if (done) toast.success(done);
			refresh++;
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'That did not work');
		}
	}
</script>

<div>
	<p class="text-sm font-medium">Reports</p>
	<p class="mb-3 text-xs text-muted-foreground">
		Posts and public servers that people here asked you to look at.
	</p>
	<PaginatedTable
		{columns}
		{filters}
		load={(p) =>
			listSiteReports({
				limit: p.limit,
				offset: p.offset,
				order: p.order,
				q: p.q,
				status: p.filters.status as ReportStatus | undefined
			})}
		refreshSignal={reports.revision + refresh}
		rowKey={(r: SiteReport) => r.id}
		searchPlaceholder="Search reports"
		initialSort={{ field: 'created_at', order: 'desc' }}
		emptyLabel="No reports"
	>
		{#snippet cell(row: SiteReport, key: string)}
			{#if key === 'what'}
				<div class="min-w-0 space-y-1 text-sm whitespace-normal">
					<p>
						<span class="font-medium">
							{row.kind === 'post' ? `Post by ${nameOf(row.target_did)}` : 'Public server'}
						</span>
						<span class="text-muted-foreground">· {REPORT_REASONS[row.reason]}</span>
					</p>
					<p class="line-clamp-4 rounded-lg bg-muted px-2 py-1 [overflow-wrap:anywhere]">
						{row.content || 'A post with no text'}
					</p>
					{#if row.details}<p class="[overflow-wrap:anywhere]">{row.details}</p>{/if}
					<p class="text-xs text-muted-foreground">
						{#if row.post_state === 'hidden'}The post is hidden.
						{:else if row.post_state === 'gone'}The post isn't public any more.{/if}
					</p>
					<div class="flex flex-wrap gap-2 pt-1">
						{#if row.post_state === 'shown'}
							<Button
								size="sm"
								variant="destructive"
								class="tap:h-11"
								onclick={() => act(setPostHidden(row.target_did, row.target_id, true), 'Hidden')}
							>
								Hide post
							</Button>
							<Button
								size="sm"
								variant="ghost"
								class="tap:h-11"
								href="/p/{encodeURIComponent(row.target_did)}/{encodeURIComponent(
									row.target_id
								)}?instance={encodeURIComponent(auth.identity?.syr_instance_url ?? '')}"
							>
								Open post
							</Button>
						{:else if row.post_state === 'hidden'}
							<Button
								size="sm"
								variant="outline"
								class="tap:h-11"
								onclick={() =>
									act(setPostHidden(row.target_did, row.target_id, false), 'Shown again')}
							>
								Show post again
							</Button>
						{:else if row.kind === 'server'}
							<Button size="sm" variant="ghost" class="tap:h-11" href="/explore?tab=servers">
								Open the list of servers
							</Button>
						{/if}
						{#if row.status === 'open'}
							<Button
								size="sm"
								class="tap:h-11"
								onclick={() => act(closeSiteReport(row.id, 'resolved'))}>Resolve</Button
							>
							<Button
								size="sm"
								variant="outline"
								class="tap:h-11"
								onclick={() => act(closeSiteReport(row.id, 'dismissed'))}>Dismiss</Button
							>
						{:else}
							<span class="self-center text-xs text-muted-foreground">
								{row.status === 'resolved' ? 'Resolved' : 'Dismissed'}{#if row.closed_by}{' '}by {nameOf(
										row.closed_by
									)}{/if}
							</span>
						{/if}
					</div>
				</div>
			{:else}
				<span class="text-xs text-muted-foreground">
					{new Date(row.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
				</span>
			{/if}
		{/snippet}
	</PaginatedTable>
</div>
