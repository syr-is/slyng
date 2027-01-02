<script lang="ts">
	// The Servers tab of Explore: the servers of this site that put themselves on the list.
	import { goto } from '$app/navigation';
	import * as Avatar from '@slyng/ui/avatar';
	import { Button } from '@slyng/ui/button';
	import {
		applyAgainAt,
		getApplications,
		loadMyApplications
	} from '@slyng/app-core/stores/applications.svelte';
	import { getInstance, loadAdminStatus } from '@slyng/app-core/stores/instance.svelte';
	import {
		allowServerListing,
		joinListedServer,
		listPublicServers,
		onServerListChange
	} from '@slyng/app-core/stores/public-servers.svelte';
	import { getServerState } from '@slyng/app-core/stores/servers.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import type { ListedServer } from '@slyng/types';
	import { Flag, Users, X } from '@lucide/svelte';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import ApplicationDialog from './application-dialog.svelte';
	import ApplicationStatus from './application-status.svelte';
	import ConfirmDialog from './confirm-dialog.svelte';
	import PaginatedTable from './paginated-table.svelte';

	const { onReport }: { onReport?: (server: ListedServer) => void } = $props();

	const instance = getInstance();
	const applications = getApplications();
	const serverState = getServerState();
	let refreshSignal = $state(0);
	let tag = $state<string | undefined>();
	let showsBlocked = $state(false);
	let removing = $state<ListedServer | null>(null);
	let applying = $state<{ server: ListedServer; questions: string[] } | null>(null);
	let busy = $state<string | null>(null);

	onMount(() => {
		void loadAdminStatus();
		loadMyApplications().catch((err) => console.warn('[applications]', err));
		return onServerListChange(() => refreshSignal++);
	});

	async function load(params: {
		limit: number;
		offset: number;
		q?: string;
		filters: Record<string, unknown>;
	}) {
		const { limit, offset, q, filters } = params;
		const blocked = !!filters.blocked;
		const page = await listPublicServers({ limit, offset, q, tag, blocked });
		showsBlocked = blocked;
		return page;
	}

	const isIn = (id: string) => serverState.servers.some((s) => s.id === id);
	const open = (id: string) => goto(`/channels/${encodeURIComponent(id)}`);

	async function join(server: ListedServer) {
		busy = server.id;
		try {
			const answer = await joinListedServer(server.id);
			if (!('application_required' in answer)) await open(server.id);
			else if (answer.applied) await loadMyApplications();
			else applying = { server, questions: answer.questions };
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't join");
		}
		busy = null;
	}

	async function allow(server: ListedServer) {
		try {
			await allowServerListing(server.id, true);
			toast.success('It can go on the list again');
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'That did not work');
		}
	}
</script>

{#if tag}
	<div class="mb-3 flex items-center gap-2 text-sm">
		<span class="text-muted-foreground">Servers with</span>
		<Button
			variant="secondary"
			class="h-9 rounded-full tap:h-11"
			aria-label="Stop filtering by #{tag}"
			onclick={() => (tag = undefined)}>#{tag} <X class="h-4 w-4" /></Button
		>
	</div>
{/if}

{#key tag}
	<PaginatedTable
		{card}
		filters={instance.isAdmin
			? [
					{
						key: 'blocked',
						kind: 'select',
						label: 'Show',
						placeholder: 'On the list',
						options: [{ value: 'true', label: 'Taken off by an admin' }]
					}
				]
			: []}
		{load}
		{refreshSignal}
		rowKey={(server: ListedServer) => server.id}
		searchPlaceholder="Search servers"
		emptyLabel="No servers found"
	/>
{/key}

{#snippet card(server: ListedServer)}
	{@const application = applications.mine(server.id)}
	{@const waits = application?.status === 'open' || !!applyAgainAt(application)}
	<article
		class="flex h-full flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xs"
	>
		<div class="relative h-24 shrink-0 bg-gradient-to-br from-primary/40 via-primary/15 to-card">
			{#if server.banner_url}
				<img
					src={proxied(server.banner_url)}
					alt=""
					loading="lazy"
					class="absolute inset-0 h-full w-full object-cover"
				/>
			{/if}
		</div>
		<div class="flex flex-1 flex-col gap-2 p-4 pt-0">
			<Avatar.Root class="-mt-7 h-14 w-14 rounded-2xl border-4 border-card bg-card">
				{#if server.icon_url}<Avatar.Image src={proxied(server.icon_url)} alt="" />{/if}
				<Avatar.Fallback class="rounded-xl text-sm">
					{server.name.slice(0, 2).toUpperCase()}
				</Avatar.Fallback>
			</Avatar.Root>
			<h3 class="line-clamp-2 font-semibold [overflow-wrap:anywhere]">{server.name}</h3>
			<p class="line-clamp-3 text-sm text-muted-foreground [overflow-wrap:anywhere]">
				{server.description}
			</p>
			{#if server.tags.length}
				<div class="flex flex-wrap gap-1.5">
					{#each server.tags as name (name)}
						<button
							type="button"
							aria-pressed={tag === name}
							class="max-w-full truncate rounded-full bg-muted px-2.5 py-1 text-xs hover:bg-accent tap:min-h-11 tap:px-4"
							onclick={() => (tag = tag === name ? undefined : name)}>#{name}</button
						>
					{/each}
				</div>
			{/if}
			<p class="flex items-center gap-1.5 text-xs text-muted-foreground">
				<Users class="h-3.5 w-3.5" />
				{server.member_count === 1 ? '1 member' : `${server.member_count} members`}
			</p>
			<div class="mt-auto flex flex-wrap items-center gap-2 pt-2">
				{#if showsBlocked}
					<Button
						variant="outline"
						class="h-9 tap:h-11"
						aria-label="Allow {server.name} on the list again"
						onclick={() => allow(server)}>Allow again</Button
					>
				{:else}
					{#if isIn(server.id)}
						<Button
							variant="secondary"
							class="h-9 tap:h-11"
							aria-label="Open {server.name}"
							onclick={() => open(server.id)}>Open</Button
						>
					{:else if application && waits}
						<ApplicationStatus {application} serverName={server.name} />
						{#if !server.applications}
							{@render enter(server)}
						{/if}
					{:else}
						{@render enter(server)}
					{/if}
					{#if instance.isAdmin}
						<Button
							variant="outline"
							class="h-9 tap:h-11"
							aria-label="Take {server.name} off the list"
							onclick={() => (removing = server)}>Take off the list</Button
						>
					{/if}
					{#if onReport}
						<Button
							variant="ghost"
							size="icon"
							class="ml-auto h-9 w-9 tap:h-11 tap:w-11"
							aria-label="Report {server.name}"
							onclick={() => onReport(server)}><Flag class="h-4 w-4" /></Button
						>
					{/if}
				{/if}
			</div>
		</div>
	</article>
{/snippet}

{#snippet enter(server: ListedServer)}
	<Button
		class="h-9 tap:h-11"
		disabled={busy === server.id}
		aria-label="{server.applications ? 'Apply to join' : 'Join'} {server.name}"
		onclick={() => join(server)}>{server.applications ? 'Apply' : 'Join'}</Button
	>
{/snippet}

{#if applying}
	<ApplicationDialog
		serverId={applying.server.id}
		serverName={applying.server.name}
		questions={applying.questions}
		onClose={() => (applying = null)}
	/>
{/if}

{#if removing}
	{@const { id, name } = removing}
	<ConfirmDialog
		title="Take {name} off the list?"
		text="Its people can't put it back until you allow it again. The server itself and its invites keep working."
		action="Take off"
		run={() => allowServerListing(id, false)}
		onClose={() => (removing = null)}
	/>
{/if}
