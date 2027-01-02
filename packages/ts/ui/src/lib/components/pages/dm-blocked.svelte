<script lang="ts">
	import { Ban } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { Button } from '@slyng/ui/button';
	import * as Avatar from '@slyng/ui/avatar';
	import PaginatedTable from '@slyng/ui/fragments/paginated-table.svelte';
	import { api } from '@slyng/app-core/api';
	import { getRelations, listBlockedBy } from '@slyng/app-core/stores/relations.svelte';
	import {
		displayName,
		federatedHandle,
		resolveProfile
	} from '@slyng/app-core/stores/profiles.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';

	interface Row {
		did: string;
		created_at: string;
	}
	type Params = { limit: number; offset: number; q?: string };

	const relations = getRelations();
	// A new block, here or by someone else, shows up by itself.
	const blocked = $derived([...relations.blocked].join());
	const blockedBy = $derived([...relations.blockedBy].join());

	async function loadBlocked(params: Params): Promise<{ items: Row[]; total: number }> {
		const page = (await api.relations.listBlocked(params)) as {
			items: { blocked_id: string; created_at: string }[];
			total: number;
		};
		return { ...page, items: page.items.map((r) => ({ ...r, did: r.blocked_id })) };
	}
	async function loadBlockedBy(params: Params): Promise<{ items: Row[]; total: number }> {
		const page = await listBlockedBy(params);
		return { ...page, items: page.items.map((r) => ({ ...r, did: r.blocker_id })) };
	}

	async function unblock(did: string) {
		try {
			await api.relations.unblock(did);
			toast.success('Unblocked');
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Something went wrong');
		}
	}

	const columns = [
		{ key: 'person', label: 'Person' },
		{ key: 'since', label: 'Since', class: 'whitespace-nowrap' }
	];
</script>

{#snippet cell(row: Row, key: string)}
	{#if key === 'person'}
		{@const profile = resolveProfile(row.did, relations.instanceFor(row.did))}
		{@const name = displayName(profile, row.did)}
		<div class="flex items-center gap-2">
			<Avatar.Root class="h-8 w-8 shrink-0">
				{#if profile.avatar_url}
					<Avatar.Image src={proxied(profile.avatar_url)} alt="" />
				{/if}
				<Avatar.Fallback class="text-[10px]">{name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
			</Avatar.Root>
			<div class="max-w-[14ch] min-w-0 sm:max-w-[32ch]">
				<p class="truncate text-sm font-medium">{name}</p>
				<p class="truncate font-mono text-[11px] text-muted-foreground">
					{federatedHandle(profile, row.did)}
				</p>
			</div>
		</div>
	{:else}
		<span class="text-xs text-muted-foreground">
			{new Date(row.created_at).toLocaleDateString()}
		</span>
	{/if}
{/snippet}

<div class="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
	<Ban class="h-4 w-4 text-muted-foreground" />
	<h1 class="text-sm font-semibold">Blocked</h1>
</div>

<main class="flex-1 overflow-y-auto">
	<div class="mx-auto max-w-3xl space-y-8 p-4 sm:p-6">
		<section aria-labelledby="blocked-by-you" class="space-y-3">
			<div>
				<h2 id="blocked-by-you" class="text-sm font-semibold">Blocked</h2>
				<p class="text-xs text-muted-foreground">
					You don't see each other's posts and stories, and can't write to each other. They can see
					that you blocked them.
				</p>
			</div>
			<PaginatedTable
				{columns}
				load={loadBlocked}
				rowKey={(r: Row) => r.did}
				refreshSignal={blocked}
				searchable={false}
				emptyLabel="You haven't blocked anyone"
				{cell}
			>
				{#snippet actions(row: Row)}
					<Button variant="outline" size="sm" onclick={() => unblock(row.did)}>Unblock</Button>
				{/snippet}
			</PaginatedTable>
		</section>

		<section aria-labelledby="blocked-by-them" class="space-y-3">
			<div>
				<h2 id="blocked-by-them" class="text-sm font-semibold">Blocked by</h2>
				<p class="text-xs text-muted-foreground">
					These people blocked you. Only they can undo it.
				</p>
			</div>
			<PaginatedTable
				{columns}
				load={loadBlockedBy}
				rowKey={(r: Row) => r.did}
				refreshSignal={blockedBy}
				searchable={false}
				emptyLabel="Nobody blocked you"
				{cell}
			/>
		</section>
	</div>
</main>
