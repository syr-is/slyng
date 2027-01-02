<script lang="ts">
	import { User, Shield, Users, Ticket, Ban, Trash2, AlertTriangle, Hash, Smile, Webhook, Compass, ClipboardList } from '@lucide/svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import SettingsLayout from '@slyng/ui/fragments/settings/settings-layout.svelte';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import { getServerState } from '@slyng/app-core/stores/servers.svelte';
	import { getPerms } from '@slyng/app-core/stores/perms.svelte';
	import ProfilePanel from '@slyng/ui/fragments/server-settings/profile-panel.svelte';
	import RolesPanel from '@slyng/ui/fragments/server-settings/roles-panel.svelte';
	import MembersPanel from '@slyng/ui/fragments/server-settings/members-panel.svelte';
	import InvitesPanel from '@slyng/ui/fragments/server-settings/invites-panel.svelte';
	import BansPanel from '@slyng/ui/fragments/server-settings/bans-panel.svelte';
	import TrashPanel from '@slyng/ui/fragments/server-settings/trash-panel.svelte';
	import DangerPanel from '@slyng/ui/fragments/server-settings/danger-panel.svelte';
	import ChannelsPanel from '@slyng/ui/fragments/server-settings/channels-panel.svelte';
	import WebhooksPanel from '@slyng/ui/fragments/server-settings/webhooks-panel.svelte';
	import DiscoveryPanel from '@slyng/ui/fragments/server-settings/discovery-panel.svelte';
	import ApplicationsPanel from '@slyng/ui/fragments/server-settings/applications-panel.svelte';
	import EmojiPanel from '@slyng/ui/fragments/server-settings/emoji-panel.svelte';

	type Tab =
		| 'profile'
		| 'discovery'
		| 'applications'
		| 'channels'
		| 'roles'
		| 'members'
		| 'invites'
		| 'bans'
		| 'emoji'
		| 'webhooks'
		| 'trash'
		| 'danger';

	const auth = getAuth();
	const serverState = getServerState();
	const perms = getPerms();
	const serverId = $derived(page.params.serverId ?? '');
	const server = $derived(serverState.activeServer);
	const isOwner = $derived(!!server && server.owner_id === auth.identity?.did);

	let activeTab = $state<Tab>('profile');
	// Links can open one, again too while this page is already there.
	$effect(() => {
		const wanted = page.url.searchParams.get('tab');
		if (wanted) activeTab = wanted as Tab;
	});

	const tabs: { id: Tab; label: string; icon: typeof User; show: boolean; danger?: boolean }[] = $derived([
		{ id: 'profile', label: 'Profile', icon: User, show: true },
		{ id: 'discovery', label: 'Discovery', icon: Compass, show: perms.canManageServer },
		{ id: 'applications', label: 'Applications', icon: ClipboardList, show: perms.canReviewApplications },
		{ id: 'channels', label: 'Channels', icon: Hash, show: perms.canManageChannels },
		{ id: 'roles', label: 'Roles', icon: Shield, show: true },
		{ id: 'members', label: 'Members', icon: Users, show: true },
		{ id: 'invites', label: 'Invites', icon: Ticket, show: perms.canCreateInvites || perms.canManageInvites },
		{ id: 'bans', label: 'Bans', icon: Ban, show: perms.canBan },
		{ id: 'emoji', label: 'Emoji', icon: Smile, show: perms.canManageEmojis },
		{ id: 'webhooks', label: 'Webhooks', icon: Webhook, show: perms.canManageChannels },
		{ id: 'trash', label: 'Trash', icon: Trash2, show: perms.canViewTrash },
		{ id: 'danger', label: 'Danger zone', icon: AlertTriangle, show: isOwner, danger: true }
	]);

	// If the route's first render lands on a tab the user can't see, fall back
	$effect(() => {
		if (perms.serverId !== serverId) return;
		const allowed = tabs.find((t) => t.id === activeTab && t.show);
		if (!allowed) activeTab = 'profile';
	});
</script>

<SettingsLayout
	title="{server?.name ?? 'Server'} settings"
	tabs={tabs.filter((t) => t.show)}
	active={activeTab}
	onSelect={(tab) => (activeTab = tab)}
	onBack={() => goto(`/channels/${encodeURIComponent(serverId)}`)}
	wide
>
	{#if activeTab === 'profile'}
		<h1 class="mb-4 text-xl font-semibold">Server profile</h1>
		<ProfilePanel {serverId} />
	{:else if activeTab === 'discovery'}
		<h1 class="mb-4 text-xl font-semibold">Discovery</h1>
		<DiscoveryPanel {serverId} onApplications={() => (activeTab = 'applications')} />
	{:else if activeTab === 'applications'}
		<h1 class="mb-4 text-xl font-semibold">Applications</h1>
		<ApplicationsPanel {serverId} />
	{:else if activeTab === 'channels'}
		<h1 class="mb-4 text-xl font-semibold">Channels</h1>
		<ChannelsPanel {serverId} />
	{:else if activeTab === 'roles'}
		<h1 class="mb-4 text-xl font-semibold">Roles</h1>
		<RolesPanel {serverId} />
	{:else if activeTab === 'members'}
		<h1 class="mb-4 text-xl font-semibold">Members</h1>
		<MembersPanel {serverId} />
	{:else if activeTab === 'invites'}
		<h1 class="mb-4 text-xl font-semibold">Invites</h1>
		<InvitesPanel {serverId} />
	{:else if activeTab === 'bans'}
		<h1 class="mb-4 text-xl font-semibold">Bans</h1>
		<BansPanel {serverId} />
	{:else if activeTab === 'emoji'}
		<h1 class="mb-4 text-xl font-semibold">Emoji &amp; media</h1>
		<EmojiPanel {serverId} />
	{:else if activeTab === 'webhooks'}
		<h1 class="mb-4 text-xl font-semibold">Webhooks</h1>
		<WebhooksPanel {serverId} />
	{:else if activeTab === 'trash'}
		<h1 class="mb-4 text-xl font-semibold">Trash</h1>
		<TrashPanel {serverId} />
	{:else if activeTab === 'danger'}
		<h1 class="mb-4 text-xl font-semibold text-destructive">Danger zone</h1>
		<DangerPanel {serverId} />
	{/if}
</SettingsLayout>
