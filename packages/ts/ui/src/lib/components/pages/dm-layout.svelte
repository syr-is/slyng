<script lang="ts">
	import { toggleMode } from 'mode-watcher';
	import { onDestroy, onMount } from 'svelte';
	import { Ban, Compass, House, Lock, MessagesSquare, Phone, UserPlus, Users, EyeOff, CircleUser, HardDrive, Inbox, MailQuestion } from '@lucide/svelte';
	import { Separator } from '@slyng/ui/separator';
	import * as Avatar from '@slyng/ui/avatar';
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import NavUser from '@slyng/ui/fragments/nav-user.svelte';
	import { api } from '@slyng/app-core/api';
	import {
		conversationName,
		getConversations,
		loadConversations,
		loadDirectCalls
	} from '@slyng/app-core/stores/conversations.svelte';
	import { getChannelUsersFor, getVoiceState } from '@slyng/app-core/voice/voice-state.svelte';
	import { Button } from '@slyng/ui/button';
	import GroupAvatar from '../fragments/group-avatar.svelte';
	import NewGroupDialog from '../fragments/new-group-dialog.svelte';
	import VoiceControls from '../fragments/voice-controls.svelte';
	import { setActiveServer } from '@slyng/app-core/stores/servers.svelte';
	import { clearRoles } from '@slyng/app-core/stores/roles.svelte';
	import { clearMembers } from '@slyng/app-core/stores/members.svelte';
	import { clearServerPerms } from '@slyng/app-core/stores/perms.svelte';
	import { clearMessages } from '@slyng/app-core/stores/messages.svelte';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import { getRelations } from '@slyng/app-core/stores/relations.svelte';
	import { getMentionInbox } from '@slyng/app-core/stores/mention-inbox.svelte';
	import { resolveProfile, displayName } from '@slyng/app-core/stores/profiles.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import { page } from '$app/state';
	import { setPageSidebar } from '@slyng/ui/fragments/swipe-layout';

	let { children } = $props();
	const conversations = getConversations();
	let creatingGroup = $state(false);
	const auth = getAuth();
	const voice = getVoiceState();
	const relations = getRelations();
	const mentionInbox = getMentionInbox();

	onMount(async () => {
		// DM context has no server, so every server-scoped store has to be
		// emptied — otherwise role colors, role pills, owner crowns, and
		// "former member" badges from the previously-viewed server leak into
		// rendering for DM partners. Mirrors the cleanup set at the top of
		// `server-layout.svelte:loadServer`, just inverted: clear only, no
		// subsequent populate. `setActiveServer(null)` already resets the
		// servers store itself (channels, categories, owner), but the roles /
		// members / perms stores live in their own modules and don't watch
		// the servers store — they need explicit clearing.
		setActiveServer(null);
		clearServerPerms();
		clearRoles();
		clearMembers();
		// Same rationale as server-layout: wipe the message pane so a
		// previously-viewed server channel can't paint while we mount the
		// DM channel page. dm-channel.svelte's gate (below) is the
		// backstop; this prevents even the brief first-frame flash.
		clearMessages();
		// Hand the DM-list sidebar off to (app)/+layout's SwipeLayout
		// drawer. It used to render inline next to the main panel, which
		// crowded the main view on mobile (the user saw both side-by-side
		// with no way to swipe between them).
		setPageSidebar(dmSidebar);
		try {
			await Promise.all([loadConversations(), loadDirectCalls()]);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Failed to load DMs');
		}
	});

	onDestroy(() => {
		setPageSidebar(undefined);
	});

	// Main list: all NON-ignored DMs. Ignored DMs live in the dedicated
	// /channels/@me/ignored tab.
	const visibleDms = $derived(
		conversations.list.filter((c) => !c.is_ignored && c.state === 'accepted')
	);

	async function openFriendDm(did: string) {
		try {
			// Pass the instance URL so the API can stub a federated user
			// row on first contact — without it the backend short-circuits
			// the upsert and downstream operations lose the federation
			// linkage.
			const ch = await api.users.createDM(did, relations.instanceFor(did));
			goto(`/channels/@me/${ch.id}`);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'Failed to open DM');
		}
	}

	async function handleSignOut() {
		try {
			await api.auth.logout();
		} catch { /* best effort */ }
		window.location.href = '/login';
	}

	const incomingCount = $derived(relations.incoming.size);
	const mentionCount = $derived(mentionInbox.count);

	const onFriends = $derived(page.url.pathname.startsWith('/channels/@me/friends'));
	const onRequests = $derived(page.url.pathname.startsWith('/channels/@me/requests'));
	const onIgnored = $derived(page.url.pathname.startsWith('/channels/@me/ignored'));
	const onDms = $derived(!onFriends && !onRequests && !onIgnored);

	const myDid = $derived(auth.identity?.did);
	const tabs = $derived([
		{ href: '/home', label: 'Feed', icon: House, match: (p: string) => p.startsWith('/home') },
		// Your own profile + posts + stories page ("You"), own DID only.
		...(myDid
			? [
					{ href: `/channels/@me/posts/${encodeURIComponent(myDid)}`, label: 'You', icon: CircleUser, match: (p: string) => p === `/channels/@me/posts/${encodeURIComponent(myDid)}` || p === `/channels/@me/posts/${myDid}` }
				]
			: []),
		{ href: '/explore', label: 'Explore', icon: Compass, match: (p: string) => /^\/(explore|tags)(\/|$)/.test(p) },
		{ href: '/channels/@me', label: 'Direct Messages', icon: MessagesSquare, match: (p: string) => p === '/channels/@me' || /^\/channels\/@me\/(?!friends|requests|message-requests|ignored|blocked|posts|library|inbox)/.test(p) },
		// `/mentions` is global across every server the caller belongs to, so the
		// inbox is an @me-scoped destination, not a per-channel header affordance.
		{ href: '/channels/@me/inbox', label: 'Inbox', icon: Inbox, badge: mentionCount, match: (p: string) => p.startsWith('/channels/@me/inbox') },
		{ href: '/channels/@me/friends', label: 'Friends', icon: Users, match: (p: string) => p.startsWith('/channels/@me/friends') },
		// `quiet`: strangers can't make anything light up.
		{ href: '/channels/@me/message-requests', label: 'Message requests', icon: MailQuestion, badge: conversations.requests.length, quiet: true, match: (p: string) => p.startsWith('/channels/@me/message-requests') },
		{ href: '/channels/@me/requests', label: 'Friend requests', icon: UserPlus, badge: incomingCount, match: (p: string) => p.startsWith('/channels/@me/requests') },
		...(myDid
			? [{ href: '/channels/@me/library', label: 'Files', icon: HardDrive, match: (p: string) => p.startsWith('/channels/@me/library') }]
			: []),
		{ href: '/channels/@me/ignored', label: 'Ignored', icon: EyeOff, match: (p: string) => p.startsWith('/channels/@me/ignored') },
		{ href: '/channels/@me/blocked', label: 'Blocked', icon: Ban, match: (p: string) => p.startsWith('/channels/@me/blocked') }
	]);
</script>

{#snippet dmSidebar()}
	<div class="flex h-full w-60 flex-col border-r border-border bg-sidebar">
		<div class="flex h-12 items-center border-b border-sidebar-border px-4">
			<span class="text-sm font-semibold text-sidebar-foreground">Home</span>
		</div>

		<!-- One scroll area for both, as the sections alone can fill a small screen. -->
		<div class="min-h-0 flex-1 overflow-y-auto">
		<!-- Section nav -->
		<nav class="space-y-0.5 px-2 py-2">
			{#each tabs as tab (tab.href)}
				{@const Icon = tab.icon}
				{@const active = tab.match(page.url.pathname)}
				<a
					href={tab.href}
					aria-current={active ? 'page' : undefined}
					class="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm transition-colors tap:py-3 motion-safe:active:scale-[0.98]
						{active
							? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
							: 'text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground'}"
				>
					<span class="flex items-center gap-2">
						<Icon class="h-4 w-4" />
						{tab.label}
					</span>
					{#if tab.badge && tab.badge > 0}
						<span
							class={tab.quiet
								? 'px-1.5 text-xs text-sidebar-foreground/50'
								: 'rounded-full bg-primary/20 px-1.5 py-0.5 text-[10px] font-semibold text-primary'}
						>
							{tab.badge}
						</span>
					{/if}
				</a>
			{/each}
		</nav>

		<Separator />

		<!-- Context-aware sidebar list: DMs, friends, incoming requests, or ignored
			 depending on which tab is active. Each tab gets a relevant list so the
			 sidebar is never empty / useless. -->
		<div class="px-2 py-2">
			{#if onDms}
				<div class="flex items-center px-2 pb-1">
					<h2 class="text-xs font-medium text-sidebar-foreground/60">Conversations</h2>
					<Button
						variant="ghost"
						size="icon"
						class="ml-auto h-7 w-7 tap:h-11 tap:w-11"
						aria-label="New group"
						onclick={() => (creatingGroup = true)}
					>
						<UserPlus class="h-4 w-4" />
					</Button>
				</div>
				{#each visibleDms as channel (channel.id)}
					{@const did = channel.other_user_id}
					{@const profile = did
						? resolveProfile(did, channel.other_user_instance_url ?? relations.instanceFor(did))
						: null}
					{@const name = conversationName(channel)}
					<a
						href="/channels/@me/{channel.id}"
						class="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent/50 hover:text-sidebar-foreground motion-safe:active:scale-[0.98]"
					>
						{#if channel.type === 'group'}
							<GroupAvatar iconUrl={channel.icon_url} class="h-8 w-8" />
						{:else}
						<Avatar.Root class="h-8 w-8">
							{#if profile?.avatar_url}
								<Avatar.Image src={proxied(profile.avatar_url)} alt={name} />
							{/if}
							<Avatar.Fallback class="text-xs">{name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
						</Avatar.Root>
						{/if}
						<span class="truncate">{name}</span>
						{#if channel.encrypted}
							<Lock class="h-3 w-3 shrink-0" aria-label="Encrypted" />
						{/if}
						{#if getChannelUsersFor(channel.id).length}
							<Phone class="ml-auto h-4 w-4 shrink-0 text-green-500" aria-label="Call in progress" />
						{/if}
						{#if channel.is_blocked}
							<span class="ml-auto rounded bg-destructive/15 px-1.5 py-0.5 text-[9px] font-medium uppercase text-destructive">blocked</span>
						{/if}
					</a>
				{/each}
				{#if visibleDms.length === 0}
					<p class="px-2 py-4 text-xs text-sidebar-foreground/50">No conversations yet</p>
				{/if}
			{:else if onFriends}
				{#each [...relations.friends] as did (did)}
					{@const profile = resolveProfile(did, relations.instanceFor(did))}
					{@const name = displayName(profile, did)}
					<button
						type="button"
						onclick={() => openFriendDm(did)}
						class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent/50 hover:text-sidebar-foreground motion-safe:active:scale-[0.98]"
					>
						<Avatar.Root class="h-8 w-8">
							{#if profile.avatar_url}
								<Avatar.Image src={proxied(profile.avatar_url)} alt={name} />
							{/if}
							<Avatar.Fallback class="text-xs">{name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
						</Avatar.Root>
						<span class="truncate">{name}</span>
					</button>
				{/each}
				{#if relations.friends.size === 0}
					<p class="px-2 py-4 text-xs text-sidebar-foreground/50">No friends yet</p>
				{/if}
			{:else if onRequests}
				{#each [...relations.incoming.entries()] as [did] (did)}
					{@const profile = resolveProfile(did, relations.instanceFor(did))}
					{@const name = displayName(profile, did)}
					<div class="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-sidebar-foreground/70">
						<Avatar.Root class="h-8 w-8">
							{#if profile.avatar_url}
								<Avatar.Image src={proxied(profile.avatar_url)} alt={name} />
							{/if}
							<Avatar.Fallback class="text-xs">{name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
						</Avatar.Root>
						<span class="truncate">{name}</span>
					</div>
				{/each}
				{#if relations.incoming.size === 0}
					<p class="px-2 py-4 text-xs text-sidebar-foreground/50">No incoming requests</p>
				{/if}
			{:else if onIgnored}
				{#each [...relations.ignored] as did (did)}
					{@const profile = resolveProfile(did, relations.instanceFor(did))}
					{@const name = displayName(profile, did)}
					<div class="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-sidebar-foreground/70">
						<Avatar.Root class="h-8 w-8">
							{#if profile.avatar_url}
								<Avatar.Image src={proxied(profile.avatar_url)} alt={name} />
							{/if}
							<Avatar.Fallback class="text-xs">{name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
						</Avatar.Root>
						<span class="truncate">{name}</span>
					</div>
				{/each}
				{#if relations.ignored.size === 0}
					<p class="px-2 py-4 text-xs text-sidebar-foreground/50">No ignored users</p>
				{/if}
			{/if}
		</div>

		</div>
		{#if voice.inVoice}<VoiceControls />{/if}
		<Separator />
		<div class="p-2">
			<NavUser
				did={auth.identity?.did ?? ''}
				syrInstanceUrl={auth.identity?.syr_instance_url}
				handleSignOut={handleSignOut}
				toggleTheme={toggleMode}
			/>
		</div>
	</div>
{/snippet}

<div class="flex h-full min-w-0 flex-1 flex-col">
	{@render children?.()}
</div>

{#if creatingGroup}<NewGroupDialog onClose={() => (creatingGroup = false)} />{/if}
