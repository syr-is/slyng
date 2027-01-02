<script lang="ts">
	import AuditLogSheet from './audit-log-sheet.svelte';
	import ReportsSheet from './reports-sheet.svelte';
	import { getReports } from '@slyng/app-core/stores/reports.svelte';
	import { getApplications } from '@slyng/app-core/stores/applications.svelte';
	import NotificationMenu from './notification-menu.svelte';
	import { getThreads } from '@slyng/app-core/stores/threads.svelte';
	import { getNotifications } from '@slyng/app-core/stores/notifications.svelte';
	import {
		LayoutDashboard,
		MessagesSquare,
		BellOff,
		ClipboardList,
		Flag,
		Hash,
		Volume2,
		ChevronDown,
		ChevronRight,
		Settings,
		UserPlus,
		MoreVertical,
		ScrollText,
		LogOut,
		Bot
	} from '@lucide/svelte';
	import { goto } from '$app/navigation';
	import { Separator } from '@slyng/ui/separator';
	import { Button } from '@slyng/ui/button';
	import * as DropdownMenu from '@slyng/ui/dropdown-menu';
	import * as Dialog from '@slyng/ui/dialog';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import NavUser from './nav-user.svelte';
	import VoiceControls from './voice-controls.svelte';
	import VoiceChannelUsers from './voice-channel-users.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import {
		getServerState,
		setServerChannels,
		removeServer,
		setActiveServer
	} from '@slyng/app-core/stores/servers.svelte';
	import { getPerms, clearServerPerms } from '@slyng/app-core/stores/perms.svelte';
	import { clearMembers } from '@slyng/app-core/stores/members.svelte';
	import { clearRoles } from '@slyng/app-core/stores/roles.svelte';
	import { getVoiceState } from '@slyng/app-core/voice/voice-state.svelte';
	import { api } from '@slyng/app-core/api';
	import { toast } from 'svelte-sonner';
	import { page } from '$app/state';

	const {
		serverName,
		bannerUrl = null,
		userDid,
		userInstanceUrl,
		onInvite,
		onSettings,
		handleSignOut,
		toggleTheme
	}: {
		serverName: string;
		bannerUrl?: string | null;
		userDid: string;
		userInstanceUrl?: string;
		onInvite: () => void;
		onSettings: () => void;
		handleSignOut: () => void | Promise<void>;
		toggleTheme: () => void;
	} = $props();

	const serverState = getServerState();
	const perms = getPerms();
	const voice = getVoiceState();
	const auth = getAuth();
	const reports = getReports();
	const applications = getApplications();
	const notifications = getNotifications();
	const threads = getThreads();
	let showReports = $state(false);
	let showLeaveConfirm = $state(false);
	let leaving = $state(false);

	const isOwner = $derived(
		!!serverState.activeServerOwnerId && serverState.activeServerOwnerId === auth.identity?.did
	);

	async function leaveServer() {
		const sid = serverState.activeServerId;
		if (!sid || leaving) return;
		leaving = true;
		try {
			await api.servers.leave(sid);
			removeServer(sid);
			setActiveServer(null);
			setServerChannels([]);
			clearMembers();
			clearRoles();
			clearServerPerms();
			toast.success(`Left ${serverName}`);
			showLeaveConfirm = false;
			goto('/channels/@me');
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Failed to leave');
		}
		leaving = false;
	}

	const categories = $derived(serverState.categories);
	const uncategorized = $derived(
		serverState.channels.filter((c) => !c.category_id).sort((a, b) => a.position - b.position)
	);

	function channelsInCategory(catId: string) {
		return serverState.channels
			.filter((c) => String(c.category_id) === catId)
			.sort((a, b) => a.position - b.position);
	}

	let collapsed = $state<Set<string>>(new Set());
	function toggleCollapse(catId: string) {
		const next = new Set(collapsed);
		if (next.has(catId)) next.delete(catId);
		else next.add(catId);
		collapsed = next;
	}

	// Audit log opens as a sheet over the current channel — `null` closed,
	// `{}` server-wide, `{ channelId }` scoped to one channel. The full page
	// still exists and the sheet's expand button navigates to it, so a
	// deep-linked /audit-log URL keeps working.
	let auditSheet = $state<{ channelId?: string } | null>(null);
</script>

{#snippet channelRow(
	channel: { id: string; name?: string; type: string; topic?: string },
	active: boolean
)}
	<div class="group relative flex items-center">
		<a
			href="/channels/{encodeURIComponent(serverState.activeServerId ?? '')}/{encodeURIComponent(
				channel.id
			)}"
			class="flex flex-1 items-center gap-1.5 rounded-md px-2 py-1.5 text-sm transition-colors tap:py-3 motion-safe:active:scale-[0.98]
				{active
				? 'bg-sidebar-accent text-sidebar-accent-foreground font-medium'
				: channel.type === 'voice' && voice.channelId === channel.id
					? 'bg-sidebar-accent/60 text-sidebar-accent-foreground'
					: 'text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground'}"
		>
			{#if channel.type === 'voice'}
				<Volume2 class="h-4 w-4 shrink-0" />
			{:else if channel.type === 'dashboard'}
				<LayoutDashboard class="h-4 w-4 shrink-0" />
			{:else}
				<Hash class="h-4 w-4 shrink-0" />
			{/if}
			<span class="truncate">{channel.name}</span>
			{#if notifications.levelFor(serverState.activeServerId ?? '', channel.id) === 'none'}
				<BellOff
					class="ml-auto h-3.5 w-3.5 shrink-0 opacity-60 group-hover:invisible tap:mr-9"
					aria-label="Muted"
				/>
			{/if}
		</a>
		<DropdownMenu.Root>
			<DropdownMenu.Trigger
				aria-label="Channel options"
				class="absolute right-1 hidden h-6 w-6 items-center justify-center rounded text-sidebar-foreground/50 hover:bg-sidebar-accent hover:text-sidebar-foreground group-hover:flex tap:right-0 tap:flex tap:h-11 tap:w-11 data-[state=open]:flex motion-safe:active:scale-95"
			>
				<MoreVertical class="h-4 w-4" />
			</DropdownMenu.Trigger>
			<DropdownMenu.Content class="w-44">
				<NotificationMenu serverId={serverState.activeServerId ?? ''} channelId={channel.id} />
				{#if perms.canViewAuditLog}
					<DropdownMenu.Item onclick={() => (auditSheet = { channelId: channel.id })}>
						<ScrollText class="mr-2 h-4 w-4" />
						Audit Log
					</DropdownMenu.Item>
				{/if}
			</DropdownMenu.Content>
		</DropdownMenu.Root>
	</div>
	{#each threads.under(channel.id) as thread (thread.id)}
		{@const href = `/channels/${encodeURIComponent(serverState.activeServerId ?? '')}/${encodeURIComponent(thread.id)}`}
		{@const open = page.params.channelId === thread.id}
		<a
			{href}
			aria-current={open ? 'page' : undefined}
			class="ml-5 flex items-center gap-1.5 rounded-md px-2 py-1 text-sm tap:py-3
				{open
				? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
				: thread.unread
					? 'font-semibold text-sidebar-foreground hover:bg-sidebar-accent/50'
					: 'text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground'}"
		>
			<MessagesSquare class="h-3.5 w-3.5 shrink-0" />
			<span class="truncate">{thread.name}</span>
			{#if thread.unread}
				<span class="ml-auto h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="Unread"></span>
			{/if}
		</a>
	{/each}
	{#if channel.type === 'voice'}
		<VoiceChannelUsers channelId={channel.id} />
	{/if}
{/snippet}

<div class="flex h-full w-60 flex-col border-r border-border bg-sidebar">
	<!-- Server header -->
	<DropdownMenu.Root>
		<DropdownMenu.Trigger
			class="relative flex h-12 w-full items-center justify-between overflow-hidden border-b border-sidebar-border px-4 hover:bg-sidebar-accent"
		>
			{#if bannerUrl}
				<img
					src={proxied(bannerUrl)}
					alt=""
					aria-hidden="true"
					class="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-40"
				/>
				<div
					class="pointer-events-none absolute inset-0 bg-gradient-to-r from-sidebar/80 via-sidebar/40 to-transparent"
				></div>
			{/if}
			<span class="relative truncate text-sm font-semibold text-sidebar-foreground drop-shadow-sm"
				>{serverName}</span
			>
			{#if serverState.activeServer?.sandbox_did}
				<span
					class="relative mr-auto ml-2 shrink-0 rounded bg-muted px-1 py-px text-[10px] leading-4 font-semibold text-muted-foreground"
					>Test server</span
				>
			{/if}
			{#if reports.waiting}
				<span
					class="relative ml-auto mr-1 rounded-full bg-destructive px-1.5 text-[11px] font-semibold tabular-nums text-white"
					aria-label="{reports.waiting} open {reports.waiting === 1 ? 'report' : 'reports'}"
				>
					{reports.waiting}
				</span>
			{/if}
			{#if applications.waiting}
				<span
					class="relative mr-1 rounded-full bg-primary px-1.5 text-[11px] font-semibold tabular-nums text-primary-foreground"
					class:ml-auto={!reports.waiting}
					aria-label="{applications.waiting} open {applications.waiting === 1
						? 'application'
						: 'applications'}"
				>
					{applications.waiting}
				</span>
			{/if}
			<ChevronDown class="relative h-4 w-4 shrink-0 text-sidebar-foreground/60" />
		</DropdownMenu.Trigger>
		<DropdownMenu.Content class="w-56">
			<NotificationMenu serverId={serverState.activeServerId ?? ''} />
			{#if perms.canManageServer}
				<DropdownMenu.Item onclick={() => goto('/bots')}>
					<Bot class="mr-2 h-4 w-4" />
					Find bots
				</DropdownMenu.Item>
			{/if}
			{#if perms.canCreateInvites}
				<DropdownMenu.Item onclick={onInvite}>
					<UserPlus class="mr-2 h-4 w-4" />
					Invite People
				</DropdownMenu.Item>
			{/if}
			{#if perms.canCreateInvites && perms.canManageServer}
				<DropdownMenu.Separator />
			{/if}
			{#if perms.canManageServer}
				<DropdownMenu.Item onclick={onSettings}>
					<Settings class="mr-2 h-4 w-4" />
					Server Settings
				</DropdownMenu.Item>
			{/if}
			{#if perms.canManageMessages}
				<DropdownMenu.Item onclick={() => (showReports = true)}>
					<Flag class="mr-2 h-4 w-4" />
					Reports
					{#if reports.waiting}
						<span class="ml-auto text-xs tabular-nums text-muted-foreground">{reports.waiting}</span
						>
					{/if}
				</DropdownMenu.Item>
			{/if}
			{#if perms.canReviewApplications}
				<DropdownMenu.Item
					onclick={() =>
						goto(
							`/channels/${encodeURIComponent(serverState.activeServerId ?? '')}/settings?tab=applications`
						)}
				>
					<ClipboardList class="mr-2 h-4 w-4" />
					Applications
					{#if applications.waiting}
						<span class="ml-auto text-xs tabular-nums text-muted-foreground"
							>{applications.waiting}</span
						>
					{/if}
				</DropdownMenu.Item>
			{/if}
			{#if perms.canViewAuditLog}
				{#if perms.canCreateInvites || perms.canManageServer}
					<DropdownMenu.Separator />
				{/if}
				<DropdownMenu.Item onclick={() => (auditSheet = {})}>
					<ScrollText class="mr-2 h-4 w-4" />
					Audit Log
				</DropdownMenu.Item>
			{/if}
			{#if !isOwner}
				{#if perms.canCreateInvites || perms.canManageServer || perms.canViewAuditLog}
					<DropdownMenu.Separator />
				{/if}
				<DropdownMenu.Item
					class="text-destructive focus:text-destructive"
					onclick={() => (showLeaveConfirm = true)}
				>
					<LogOut class="mr-2 h-4 w-4" />
					Leave Server
				</DropdownMenu.Item>
			{/if}
		</DropdownMenu.Content>
	</DropdownMenu.Root>

	<!-- Channel list -->
	<div class="flex-1 overflow-y-auto px-2 py-2">
		<!-- Uncategorized channels (text + voice) -->
		{#each uncategorized as channel (channel.id)}
			{@const active = page.params.channelId === channel.id}
			{@render channelRow(channel, active)}
		{/each}

		<!-- Categories -->
		{#each categories as cat (cat.id)}
			{@const catChannels = channelsInCategory(cat.id)}
			{@const isCollapsed = collapsed.has(cat.id)}
			<div class="mt-2">
				<button
					type="button"
					onclick={() => toggleCollapse(cat.id)}
					class="mb-0.5 flex min-w-11 items-center gap-0.5 px-1 text-[11px] font-semibold uppercase tracking-wide text-sidebar-foreground/50 transition-colors hover:text-sidebar-foreground tap:min-h-11 motion-safe:active:scale-95"
				>
					{#if isCollapsed}
						<ChevronRight class="h-3 w-3" />
					{:else}
						<ChevronDown class="h-3 w-3" />
					{/if}
					{cat.name}
				</button>
				{#if !isCollapsed}
					{#each catChannels as channel (channel.id)}
						{@const active = page.params.channelId === channel.id}
						{@render channelRow(channel, active)}
					{/each}
					{#if catChannels.length === 0}
						<p class="px-2 py-1 text-[11px] text-sidebar-foreground/30">Empty</p>
					{/if}
				{/if}
			</div>
		{/each}
	</div>

	<VoiceControls />

	<Separator />
	<div class="p-2">
		<NavUser did={userDid} syrInstanceUrl={userInstanceUrl} {handleSignOut} {toggleTheme} />
	</div>
</div>

<Dialog.Root
	open={showLeaveConfirm}
	onOpenChange={(v) => {
		if (!v && !leaving) showLeaveConfirm = false;
	}}
>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title class="flex items-center gap-2 text-destructive">
				<LogOut class="h-5 w-5" />
				Leave {serverName}?
			</Dialog.Title>
			<Dialog.Description>
				You'll stop receiving messages and need a new invite to rejoin. Your messages stay.
			</Dialog.Description>
		</Dialog.Header>
		<Dialog.Footer>
			<Button variant="outline" disabled={leaving} onclick={() => (showLeaveConfirm = false)}>
				Cancel
			</Button>
			<Button variant="destructive" disabled={leaving} onclick={leaveServer}>
				{leaving ? 'Leaving…' : 'Leave server'}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>

{#if showReports}
	<ReportsSheet serverId={serverState.activeServerId ?? ''} onClose={() => (showReports = false)} />
{/if}

{#if auditSheet}
	<AuditLogSheet
		serverId={serverState.activeServerId ?? ''}
		channelId={auditSheet.channelId}
		onClose={() => (auditSheet = null)}
	/>
{/if}
