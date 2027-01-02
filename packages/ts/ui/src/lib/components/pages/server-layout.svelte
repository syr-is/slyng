<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { toggleMode } from 'mode-watcher';
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { WsOp, type VoiceState } from '@slyng/types';
	import { apiUrl } from '@slyng/app-core/host';
	import { onWsEvent } from '@slyng/app-core/stores/ws.svelte';
	import { setPageSidebar } from '@slyng/ui/fragments/swipe-layout';
	import ChannelSidebar from '@slyng/ui/fragments/channel-sidebar.svelte';
	import InviteDialog from '@slyng/ui/fragments/invite-dialog.svelte';
	import ModerationSheet from '@slyng/ui/fragments/moderation-sheet.svelte';
	import { getModerationTarget, closeModeration } from '@slyng/app-core/stores/moderation-target.svelte';
	import {
		countChannelEvents,
		getServerState,
		setActiveServer,
		setActiveServerOwner,
		setServerChannels,
		setServerCategories,
		upsertServer
	} from '@slyng/app-core/stores/servers.svelte';
	import { setServerPerms, clearServerPerms, scheduleRefetch } from '@slyng/app-core/stores/perms.svelte';
	import { getReports, refreshWaitingReports } from '@slyng/app-core/stores/reports.svelte';
	import { refreshWaitingApplications } from '@slyng/app-core/stores/applications.svelte';
	import ReportDialog from '@slyng/ui/fragments/report-dialog.svelte';
	import { setRoles, clearRoles } from '@slyng/app-core/stores/roles.svelte';
	import { loadFollowedThreads } from '@slyng/app-core/stores/threads.svelte';
	import { setMembers, refreshMembers, clearMembers, getMembers } from '@slyng/app-core/stores/members.svelte';
	import { clearMessages } from '@slyng/app-core/stores/messages.svelte';
	import { watchProfiles, unwatchProfiles } from '@slyng/app-core/stores/profiles.svelte';
	import { setChannelUsers, clearChannelUsers } from '@slyng/app-core/voice/voice-state.svelte';
	import { subscribeChannels, unsubscribeChannels } from '@slyng/app-core/stores/ws.svelte';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import { api } from '@slyng/app-core/api';
	import { page } from '$app/state';

	let { children } = $props();
	const auth = getAuth();
	const serverId = $derived(page.params.serverId ?? '');

	const serverState = getServerState();
	const active = $derived(serverState.activeServer);
	const serverName = $derived(active?.name ?? 'Server');
	const serverDescription = $derived(active?.description ?? '');
	const serverOwnerId = $derived(active?.owner_id ?? '');
	const serverIconUrl = $derived(active?.icon_url ?? null);
	const serverBannerUrl = $derived(active?.banner_url ?? null);
	const serverInviteBgUrl = $derived(active?.invite_background_url ?? null);
	let showInvite = $state(false);
	let loadingServerId: string | null = null;
	// DIDs currently registered for federated hash watching — unregistered
	// when we switch servers so we don't grow the backend watchlist.
	let watchedDids: string[] = [];
	// WS topics (serverId + each channelId) we've subscribed to — so we can
	// unsubscribe when switching servers and not fan-out N servers of events.
	let subscribedTopics: string[] = [];

	const isOwner = $derived(serverOwnerId === auth.identity?.did);

	async function loadServer(id: string) {
		if (loadingServerId === id) return;
		loadingServerId = id;
		setActiveServer(id);
		clearServerPerms();
		clearRoles();
		clearMembers();
		// Wipe the message pane synchronously so the old channel's messages
		// can't paint while we transition into the new server's default
		// channel. Without this the `[serverId]/+page.svelte` → goto
		// `[channelId]/+page.svelte` sequence remounts `channel-page` with
		// the message store still pointing at the previous channel's array;
		// its initial render paints those messages before its `$effect`
		// runs `loadChannel` and calls `setCurrentChannel(newId, [])`.
		clearMessages();

		// Unwatch previous server's member profiles
		if (watchedDids.length) {
			unwatchProfiles(watchedDids);
			watchedDids = [];
		}

		// Drop WS subscriptions for the previous server's topics so the gateway
		// stops fanning events for it. Otherwise every server we've visited
		// this session keeps delivering events, unbounded.
		if (subscribedTopics.length) {
			unsubscribeChannels(subscribedTopics);
			subscribedTopics = [];
		}

		// Clear stale voice-channel user lists from the previous server.
		clearChannelUsers();

		try {
			const [server, channels, categories, perms, roles, members] = await Promise.all([
				api.servers.get(id),
				api.servers.channels(id),
				api.categories.list(id).catch(() => []),
				api.roles
					.myPermissions(id)
					.catch(() => ({
						permissions: '0',
						permissions_allow: '0',
						permissions_deny: '0',
						highest_role_position: 0,
						is_owner: false
					})),
				api.roles.list(id).catch(() => []),
				api.servers.members(id).catch(() => [])
			]);
			// Bail if user switched server mid-fetch
			if (loadingServerId !== id) return;
			upsertServer({
				id: String(server.id),
				name: server.name ?? 'Server',
				description: server.description ?? null,
				icon_url: server.icon_url ?? null,
				banner_url: server.banner_url ?? null,
				invite_background_url: server.invite_background_url ?? null,
				owner_id: server.owner_id ?? '',
				member_count: server.member_count ?? 0
			});
			setActiveServerOwner(server.owner_id || null);
			setServerChannels(channels);
			setServerCategories(categories);
			{
				const p = perms as {
					permissions: string;
					highest_role_position?: number;
					is_owner?: boolean;
				};
				setServerPerms(id, p.permissions || '0', {
					highest_role_position: p.highest_role_position ?? 0,
					is_owner: !!p.is_owner
				});
			}
			setRoles(id, roles);
			void refreshWaitingReports(id);
			void refreshWaitingApplications(id);
			loadFollowedThreads(id).catch((err) => console.warn('[threads]', err));
			setMembers(id, members);

			const channelIds = channels.map((c) => String(c.id));
			// Also subscribe to the server-level topic so we receive
			// CHANNEL_CREATE/UPDATE/DELETE / ROLE_* / MEMBER_* / voice state
			// broadcasts for the current server only.
			const topics = [id, ...channelIds];
			subscribeChannels(topics);
			subscribedTopics = topics;

			// Snapshot current voice-channel occupancy for every voice channel
			// in this server so user lists are populated immediately — the WS
			// broadcasts will keep them live from here on.
			try {
				const states = await api.servers.voiceStates(id);
				// `voiceStates` is typed `Record<string, unknown>` at the WASM
				// boundary; the runtime shape is per-channel VoiceState arrays.
				for (const [channelId, users] of Object.entries(states) as [string, VoiceState[]][]) {
					setChannelUsers(channelId, users.map((u) => ({
						user_id: u.user_id,
						self_mute: u.self_mute ?? false,
						self_deaf: u.self_deaf ?? false,
						server_mute: u.server_mute ?? false,
						server_deaf: u.server_deaf ?? false,
						has_camera: u.has_camera ?? false,
						has_screen: u.has_screen ?? false
					})));
				}
			} catch { /* non-critical — WS will fill in as people join */ }

			// Profile-hash watches are driven entirely by the member-list
			// effect below: setMembers above triggers it, it diffs against
			// `watchedDids` (still empty for a fresh server) and fires
			// `watchProfiles` for the whole roster. Calling it inline here
			// would double up — both paths would emit WATCH_PROFILES with
			// the same DIDs.
		} catch (err) {
			if (loadingServerId !== id) return;
			setServerChannels([]);
			toast.error(err instanceof Error ? err.message : 'Failed to load server');
		}
	}

	$effect(() => {
		if (serverId) loadServer(serverId);
	});

	// Auto-subscribe to any channel created in this server during the session
	// so we keep getting per-channel events (MESSAGE_*, voice state, typing).
	const serverStateLocal = getServerState();
	$effect(() => {
		if (!subscribedTopics.length) return;
		const known = new Set(subscribedTopics);
		const missing = serverStateLocal.channels
			.map((c) => String(c.id))
			.filter((id) => !known.has(id));
		if (missing.length) {
			subscribeChannels(missing);
			subscribedTopics = [...subscribedTopics, ...missing];
		}
	});

	// Sync profile watches with member list — watch joins, unwatch leaves
	const memberStore = getMembers();
	$effect(() => {
		const activeDids = new Set(memberStore.list.map((m) => m.user_id));
		const currentDids = new Set(watchedDids);

		// Watch new members
		const newWatches = memberStore.list
			.filter((m) => !!m.syr_instance_url && !currentDids.has(m.user_id))
			.map((m) => ({ did: m.user_id, instance_url: m.syr_instance_url! }));
		if (newWatches.length > 0) {
			watchProfiles(newWatches);
		}

		// Unwatch removed members
		const removed = watchedDids.filter((did) => !activeDids.has(did));
		if (removed.length > 0) {
			unwatchProfiles(removed);
		}

		// Not those whose instance we don't know yet, or they would never be watched.
		watchedDids = memberStore.list.filter((m) => m.syr_instance_url).map((m) => m.user_id);
	});

	// Tear down subscriptions + profile watches when the user leaves this
	// server segment (nav to /settings, /channels/@me, signout, route unmount).
	// Without this, the old server's topics keep delivering events until a
	// different server's load fires.
	//
	// `onWsEvent` returns an unsubscribe fn — collect them so onDestroy
	// runs them all. Without this, every remount stacks another listener
	// and a single event fans out to N copies of the handler.
	const wsUnsubs: Array<() => void> = [];

	onDestroy(() => {
		if (subscribedTopics.length) {
			unsubscribeChannels(subscribedTopics);
			subscribedTopics = [];
		}
		if (watchedDids.length) {
			unwatchProfiles(watchedDids);
			watchedDids = [];
		}
		setPageSidebar(undefined);
		for (const unsub of wsUnsubs) unsub();
		wsUnsubs.length = 0;
	});

	// Hand the channel sidebar off to (app)/+layout's SwipeLayout drawer
	// so on mobile the user sees only the chat by default; swipe right
	// reveals rail + channel list together. Inline rendering caused the
	// sidebar to crowd the chat on narrow screens.
	onMount(() => {
		setPageSidebar(channelDrawer);
		// Refetch the channel list when permission overrides change —
		// channels may become visible or hidden, and per-channel
		// my_permissions bitmasks shift.
		wsUnsubs.push(
			// Our own roles or a timeout changed: same consequence for channels.
			onWsEvent(WsOp.MEMBER_UPDATE, (data) => {
				const { user_id, server_id } = data as { user_id?: string; server_id?: string };
				if (user_id === auth.identity?.did && server_id === serverId) void refreshChannels();
			}),
			// What changed while we were loading, or while the connection was down.
			onWsEvent(WsOp.SUBSCRIBED, (data) => {
				if (!(data as { channel_ids: string[] }).channel_ids.includes(serverId)) return;
				refreshSoon();
				refreshMembers((id) => api.servers.members(id)).catch((err) => console.warn('[members]', err));
			}),
			onWsEvent(WsOp.PERMISSION_OVERRIDE_UPDATE, () => void refreshChannels()),
			...[WsOp.ROLE_CREATE, WsOp.ROLE_UPDATE, WsOp.ROLE_DELETE].map((op) =>
				onWsEvent(op, refreshSoon)
			),
			() => clearTimeout(refreshTimer),
			onWsEvent(WsOp.SERVER_DELETE, (data) => {
				const { id } = data as { id?: string };
				if (id && String(id) === serverId) {
					toast.info('This server was deleted');
					goto('/channels/@me');
				}
			}),
			// If the local user is removed (kicked / banned) from the server
			// we're currently viewing, bail out. Rail-level cleanup lives in
			// the servers store; this handler just ejects the view.
			onWsEvent(WsOp.MEMBER_REMOVE, (data) => {
				const { user_id, server_id } = data as { user_id?: string; server_id?: string };
				if (!user_id || !server_id) return;
				if (String(server_id) !== serverId) return;
				if (user_id !== auth.identity?.did) return;
				toast.info('You were removed from this server');
				goto('/channels/@me');
			})
		);
	});

	/** Moving a role up or down sends one event for each role. */
	let refreshTimer: ReturnType<typeof setTimeout> | undefined;
	function refreshSoon() {
		clearTimeout(refreshTimer);
		refreshTimer = setTimeout(refreshChannels, 150);
	}

	let latestRefresh = 0;
	/** Channels, and what we may do in each, after our access changed. */
	async function refreshChannels() {
		const id = serverId;
		if (!id) return;
		const turn = ++latestRefresh;
		const events = countChannelEvents();
		try {
			const [channels, categories] = await Promise.all([
				api.servers.channels(id),
				api.categories.list(id).catch(() => null)
			]);
			if (turn !== latestRefresh) return;
			// Something changed while this was on its way, and it may not be in here.
			if (events !== countChannelEvents()) return refreshSoon();
			// Bail if the user switched servers while the fetch was in flight:
			// otherwise we'd overwrite the new server's channel list with this
			// one's, and leak the old server's topics into `subscribedTopics`.
			if (id !== serverId) return;
			// First, as a channel in an unknown one isn't shown.
			if (categories) setServerCategories(categories);
			setServerChannels(channels);
			const known = new Set(subscribedTopics);
			const missing = channels.map((c) => String(c.id)).filter((cid) => !known.has(cid));
			if (missing.length) {
				subscribeChannels(missing);
				subscribedTopics = [...subscribedTopics, ...missing];
			}
		} catch {
			/* best-effort */
		}
	}

	// A timeout ends by the clock, with no event to announce it.
	const reports = getReports();
	const timeoutEnds = $derived.by(() => {
		const until = memberStore.list.find((m) => m.user_id === auth.identity?.did)?.timeout_until;
		return until ? new Date(until).getTime() : 0;
	});
	$effect(() => {
		const left = timeoutEnds - Date.now();
		// Browsers can't wait longer than this in one timer, and nobody keeps a
		// tab open for 24 days: a reload settles it either way.
		if (left <= 0 || left > 2 ** 31 - 1) return;
		const timer = setTimeout(() => {
			scheduleRefetch();
			void refreshChannels();
		}, left + 250);
		return () => clearTimeout(timer);
	});

	async function handleSignOut() {
		try {
			await api.auth.logout();
		} catch { /* best effort */ }
		window.location.href = '/login';
	}
</script>

{#snippet channelDrawer()}
	<ChannelSidebar
		{serverName}
		bannerUrl={serverBannerUrl}
		userDid={auth.identity?.did ?? ''}
		userInstanceUrl={auth.identity?.syr_instance_url}
		onInvite={() => (showInvite = true)}
		onSettings={() => goto(`/channels/${encodeURIComponent(serverId)}/settings`)}
		handleSignOut={handleSignOut}
		toggleTheme={toggleMode}
	/>
{/snippet}

<div class="flex h-full min-h-0 min-w-0 flex-1 flex-col">
	{@render children?.()}
</div>

<InviteDialog
	open={showInvite}
	{serverId}
	onClose={() => (showInvite = false)}
/>

{#if getModerationTarget().value}
	{@const target = getModerationTarget().value!}
	<ModerationSheet
		{serverId}
		userId={target.did}
		instanceUrl={target.instance_url}
		onClose={closeModeration}
	/>
{/if}

{#if reports.target}
	<ReportDialog target={reports.target} />
{/if}
