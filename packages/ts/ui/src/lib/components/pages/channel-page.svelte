<script lang="ts">
	import AuditLogSheet from '@slyng/ui/fragments/audit-log-sheet.svelte';
	import { onDestroy } from 'svelte';
	import { Hash, MessagesSquare, Users, Pin, ScrollText, Eye, EyeOff, Search } from '@lucide/svelte';
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import * as Tooltip from '@slyng/ui/tooltip';
	import MessageItem from '@slyng/ui/fragments/message-item.svelte';
	import PollDialog from '@slyng/ui/fragments/poll-dialog.svelte';
	import MessageInput from '@slyng/ui/fragments/message-input.svelte';
	import MemberList from '@slyng/ui/fragments/member-list.svelte';
	import PinsPanel from '@slyng/ui/fragments/pins-panel.svelte';
	import SearchDialog from '../fragments/message-search/search-dialog.svelte';
	import VoiceRoomView from '@slyng/ui/fragments/voice-room-view.svelte';
	import { Permissions } from '@slyng/types';
	import { setPageMembers, setPane } from '@slyng/ui/fragments/swipe-layout';
	import { IsMobile } from '@slyng/ui/sidebar';
	import { api } from '@slyng/app-core/api';
	import { createCountdown } from '@slyng/app-core/stores/countdown.svelte';
	import { getMembers } from '@slyng/app-core/stores/members.svelte';
	import { openReport } from '@slyng/app-core/stores/reports.svelte';
	import { toggleReaction } from '@slyng/app-core/reactions';
	import {
		getThreads,
		loadThread,
		setThreadOnScreen
	} from '@slyng/app-core/stores/threads.svelte';
	import { idpJson } from '@slyng/app-core/idp-fetch';
	import ThreadDialog from '../fragments/thread-dialog.svelte';
	import ThreadHeader from '../fragments/thread-header.svelte';
	import ThreadsPanel from '../fragments/threads-panel.svelte';
	import { subscribeChannels, unsubscribeChannels } from '@slyng/app-core/stores/ws.svelte';
	import { setCurrentChannel, getMessages, addMessage, type MessageData } from '@slyng/app-core/stores/messages.svelte';
	import { setTypingChannel, getTyping } from '@slyng/app-core/stores/typing.svelte';
	import { getProfile, displayName } from '@slyng/app-core/stores/profiles.svelte';
	import { setActiveChannelForUnread } from '@slyng/app-core/stores/unread.svelte';
	import { getServerState } from '@slyng/app-core/stores/servers.svelte';
	import { getPerms } from '@slyng/app-core/stores/perms.svelte';
	import { page } from '$app/state';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import { formatDateLabel } from '@slyng/app-core/utils/date';

	const auth = getAuth();
	const channelId = $derived(page.params.channelId ?? '');
	const serverId = $derived(page.params.serverId ?? '');
	const serverState = getServerState();
	const perms = getPerms();

	// Derive channel info from the store
	const threads = getThreads();
	const thread = $derived(threads.get(channelId));
	/** The channel whose settings and permissions apply: a thread's parent. */
	const scopeId = $derived(thread?.parent_id ?? channelId);
	const channelInfo = $derived(serverState.channels.find((c) => c.id === scopeId));
	const channelName = $derived((thread ?? channelInfo)?.name || '');
	const threadHref = (id: string) =>
		`/channels/${encodeURIComponent(serverId)}/${encodeURIComponent(id)}`;
	const canStartThreads = $derived(
		!thread && perms.canInChannel(scopeId, Permissions.SEND_MESSAGES)
	);
	let threadFrom = $state<string | null>(null);
	let showThreads = $state(false);
	let rootMessage = $state<MessageData | null>(null);

	// Not one of the server's channels, so it should be a thread.
	const maybeThread = $derived(
		serverState.channels.length > 0 && !serverState.channels.some((c) => c.id === channelId)
	);
	$effect(() => {
		const id = channelId;
		rootMessage = null;
		if (!maybeThread) return;
		subscribeChannels([id]);
		loadThread(id)
			.then(async ({ parent_id, root_message_id }) => {
				if (id !== channelId) return;
				setThreadOnScreen(id);
				if (!root_message_id) return;
				const path = [parent_id, 'messages', root_message_id].map(encodeURIComponent).join('/');
				const root = await idpJson<MessageData>(`/channels/${path}`).catch(() => null);
				if (id === channelId) rootMessage = root;
			})
			.catch((err) => toast.error(err instanceof Error ? err.message : 'Thread not found'));
		return () => {
			setThreadOnScreen(null);
			unsubscribeChannels([id]);
		};
	});
	const channelTopic = $derived(channelInfo?.topic || '');
	const isVoice = $derived(channelInfo?.type === 'voice');
	const canSendHere = $derived(perms.canInChannel(scopeId, Permissions.SEND_MESSAGES));

	let showMembers = $state(true);
	let showPins = $state(false);
	let showSearch = $state(false);
	let showPoll = $state(false);
	/**
	 * Channel-scoped "show removed messages" toggle. Ephemeral — resets on
	 * channel switch. Only meaningful for users with VIEW_REMOVED_MESSAGES;
	 * the toggle button is hidden otherwise. When false, deleted messages
	 * are filtered from the timeline render (and never entered the local
	 * store for non-priv users in the first place).
	 */
	let showRemoved = $state(false);
	const MAX_REPLIES = 5;
	let replyTo = $state<{ id: string; content: string }[]>([]);
	let messagesContainer: HTMLDivElement | undefined = $state();
	let messagesInner: HTMLDivElement | undefined = $state();
	let loadingOlder = $state(false);
	let hasMoreMessages = $state(true);
	/**
	 * Whether the view is pinned to the newest message. Flips to `false` when
	 * the user scrolls up; back to `true` when they scroll within ~60 px of
	 * the bottom. Used by the ResizeObserver below to decide whether a
	 * height-change (images decoding, reactions landing, ...) should re-pin
	 * the scroll to the bottom.
	 */
	let stickToBottom = $state(true);
	const STICK_SLOP_PX = 60;

	const messageStore = getMessages();
	const typingStore = getTyping();
	const isMobile = new IsMobile();

	// Members panel: always register on mobile so the swipe / button can
	// always reveal it; on desktop the existing `showMembers` toggle
	// continues to hide / show the right column.
	$effect(() => {
		if (isMobile.current || showMembers) {
			setPageMembers(membersDrawer);
		} else {
			setPageMembers(undefined);
		}
	});
	onDestroy(() => setPageMembers(undefined));

	function toggleMembers() {
		if (isMobile.current) {
			// On mobile the panel is always registered — the button just
			// opens the SwipeLayout drawer.
			setPane('right');
		} else {
			showMembers = !showMembers;
		}
	}

	const members = getMembers();
	const timeoutUntil = $derived(
		members.list.find((m) => m.user_id === auth.identity?.did)?.timeout_until
	);
	const timeoutLeft = createCountdown(() => (timeoutUntil ? new Date(timeoutUntil).getTime() : 0));

	// Counted from your last message here rather than from the click, so the
	// wait is still right after a reload or a message sent from another device.
	const slowMode = createCountdown(() => {
		const seconds = channelInfo?.slow_mode_seconds ?? 0;
		if (
			!seconds ||
			perms.canInChannel(scopeId, Permissions.MANAGE_MESSAGES) ||
			perms.canInChannel(scopeId, Permissions.MANAGE_CHANNELS)
		) {
			return 0;
		}
		const last = messageStore.list.findLast((m) => m.sender_id === auth.identity?.did);
		return last ? new Date(last.created_at).getTime() + seconds * 1000 : 0;
	});

	let loadedChannelId: string | null = null;

	async function loadChannel(chId: string) {
		if (loadedChannelId === chId) return;
		loadedChannelId = chId;
		// Clear previous channel's view immediately so user sees no stale messages
		setCurrentChannel(chId, [], false);
		hasMoreMessages = true;
		replyTo = [];
		// Fresh channel: pin to newest + reset "show removed" toggle. The
		// ResizeObserver below will keep us anchored while images decode in.
		stickToBottom = true;
		showRemoved = false;

		try {
			// Privileged viewers get deleted rows in the initial payload so the
			// toggle is pure render-time filtering (no round-trip on flip).
			// Non-privileged callers receive a stripped response either way —
			// server-side filter ignores include_deleted without the perm.
			const msgs = await api.channels.messages(chId, {
				limit: 50,
				include_deleted: perms.canViewRemovedMessages
			});
			if (loadedChannelId !== chId) return; // user switched again
			setCurrentChannel(chId, msgs);
			setTypingChannel(chId);
			setActiveChannelForUnread(chId);
			subscribeChannels([chId]);
			hasMoreMessages = msgs.length >= 50;
		} catch {
			if (loadedChannelId === chId) toast.error('Failed to load channel');
		}
	}

	// Client-side visibility filter. Non-priv users never have deleted rows
	// in the store to begin with (messages.svelte.ts drops them on WS + the
	// backend excludes them from HTTP). Privileged users toggle between
	// showing + hiding deleted rows here.
	//
	// Gated on `messageStore.channelId === channelId` so a server-switch
	// transition can't render the previous channel's messages: when the
	// URL has settled on the new channel but `loadChannel` hasn't yet
	// flipped `currentChannelId` (or `clearMessages` from the server
	// switch nulled it), this evaluates to `[]` instead of leaking the
	// stale array. Belt to `clearMessages` in `server-layout`'s
	// `loadServer`; covers the case where channel-page stays mounted
	// across a same-route param change.
	const visibleMessages = $derived(
		messageStore.channelId === channelId
			? messageStore.list.filter((m) => showRemoved || !m.deleted)
			: []
	);

	// Group consecutive messages by the same author inside a 5-minute window.
	// Replies break grouping so the reply bar always has breathing room above
	// it. The result decorates each visible row with a `grouped` flag that
	// `<MessageItem>` uses to hide the header/avatar and drop a timestamp in
	// the left gutter instead.
	const GROUP_WINDOW_MS = 5 * 60 * 1000;
	const groupedMessages = $derived.by(() => {
		const out: Array<{ msg: (typeof visibleMessages)[number]; grouped: boolean }> = [];
		let prev: (typeof visibleMessages)[number] | undefined;
		for (const m of visibleMessages) {
			const hasReply = Array.isArray(m.reply_to) ? m.reply_to.length > 0 : !!m.reply_to;
			const sameSender = !!prev && prev.sender_id === m.sender_id;
			const withinWindow =
				!!prev &&
				new Date(m.created_at).getTime() - new Date(prev.created_at).getTime() <
					GROUP_WINDOW_MS;
			out.push({ msg: m, grouped: sameSender && withinWindow && !hasReply });
			prev = m;
		}
		return out;
	});

	$effect(() => {
		if (channelId) loadChannel(channelId);
	});

	/**
	 * React to VIEW_REMOVED_MESSAGES flipping mid-session. If the actor gains
	 * the perm we refetch the current channel with include_deleted=true to
	 * pull historical deleted rows that never entered the store. If the actor
	 * loses the perm we refetch without the flag (backend strips deleted
	 * rows) AND force the toggle off so any currently-revealed rows collapse.
	 *
	 * The backend also stops sending MESSAGE_UPDATE(deleted:true) to the
	 * demoted user after the perm change — they start receiving MESSAGE_DELETE
	 * instead. This effect keeps the initial-state of the page coherent with
	 * that new WS contract.
	 */
	let lastKnownReveal = $state<boolean | null>(null);
	$effect(() => {
		const reveal = perms.canViewRemovedMessages;
		if (lastKnownReveal === null) {
			lastKnownReveal = reveal;
			return;
		}
		if (lastKnownReveal === reveal) return;
		lastKnownReveal = reveal;
		if (!channelId || loadedChannelId !== channelId) return;
		refetchForPermChange(channelId, reveal);
	});

	async function refetchForPermChange(chId: string, reveal: boolean) {
		try {
			const msgs = await api.channels.messages(chId, {
				limit: 50,
				include_deleted: reveal
			});
			if (loadedChannelId !== chId) return;
			setCurrentChannel(chId, msgs);
			hasMoreMessages = msgs.length >= 50;
			if (!reveal) showRemoved = false;
		} catch {
			if (loadedChannelId === chId) toast.error('Failed to refresh channel');
		}
	}

	// Handle ?jump=<messageId> hand-off from the moderation sheet. When the
	// target is already in the initially-loaded page we jump right away; when
	// it's older we keep the param in the URL and let the user scroll up /
	// infinite-load it into view.
	$effect(() => {
		const target = page.url.searchParams.get('jump');
		if (!target) return;
		// Wait a tick for the initial channel load to hydrate the store, then
		// jump — loading older pages first if the target is deeper in history.
		const t = setTimeout(() => {
			void ensureAndJump(target);
			// Strip the query param without adding a history entry
			const url = new URL(page.url);
			url.searchParams.delete('jump');
			history.replaceState(history.state, '', url.toString());
		}, 300);
		return () => clearTimeout(t);
	});

	// Auto-scroll on new messages (only if already near bottom).
	// The ResizeObserver below also handles image-decode growth; this effect
	// covers the case where a new message arrives but no image load follows.
	let prevMessageCount = 0;
	$effect(() => {
		const count = messageStore.list.length;
		if (count > prevMessageCount && messagesContainer && stickToBottom) {
			requestAnimationFrame(() => {
				if (messagesContainer) messagesContainer.scrollTop = messagesContainer.scrollHeight;
			});
		}
		prevMessageCount = count;
	});

	// Keep the view pinned to the bottom while the inner content height grows
	// (images decoding, reactions/edits landing). Respects `stickToBottom` so
	// a user who has scrolled up doesn't get yanked back down.
	$effect(() => {
		if (!messagesInner || !messagesContainer) return;
		const ro = new ResizeObserver(() => {
			if (!messagesContainer) return;
			if (stickToBottom) messagesContainer.scrollTop = messagesContainer.scrollHeight;
		});
		ro.observe(messagesInner);
		// A taller composer leaves less room for them.
		ro.observe(messagesContainer);
		return () => ro.disconnect();
	});

	// Scroll handler: update stick-to-bottom state + trigger older-page load
	async function handleScroll() {
		if (!messagesContainer) return;
		const distFromBottom =
			messagesContainer.scrollHeight - messagesContainer.scrollTop - messagesContainer.clientHeight;
		stickToBottom = distFromBottom <= STICK_SLOP_PX;

		if (loadingOlder || !hasMoreMessages) return;
		if (messagesContainer.scrollTop < 100) {
			loadingOlder = true;
			const oldestMsg = messageStore.list[0];
			if (oldestMsg) {
				// Snapshot channelId so a fast channel-switch mid-fetch can't
				// commit the previous channel's older page onto the new one's
				// timeline. Mirrors the `loadedChannelId` guard in `loadChannel`.
				const reqChannelId = channelId;
				try {
					const older = await api.channels.messages(reqChannelId, {
						before: oldestMsg.created_at,
						limit: 50,
						include_deleted: perms.canViewRemovedMessages
					});
					// Don't `return` here — the `loadingOlder = false` at the
					// bottom needs to run so the next scroll attempt isn't
					// silently blocked. Just skip the commit.
					if (loadedChannelId === reqChannelId) {
						if (older.length < 50) hasMoreMessages = false;
						if (older.length > 0) {
							const prevHeight = messagesContainer.scrollHeight;
							// Prepend older messages
							const current = messageStore.list;
							setCurrentChannel(reqChannelId, [...older, ...current]);
							// Maintain scroll position
							requestAnimationFrame(() => {
								if (messagesContainer) {
									messagesContainer.scrollTop = messagesContainer.scrollHeight - prevHeight;
								}
							});
						}
					}
				} catch {
					if (loadedChannelId === reqChannelId) toast.error('Failed to load older messages');
				}
			}
			loadingOlder = false;
		}
	}

	async function handleSend(
		content: string,
		replyToIds?: string[],
		attachments?: Array<{
			url: string;
			filename: string;
			mime_type: string;
			size: number;
			width?: number;
			height?: number;
		}>
	) {
		// Snapshot the channel the user pressed Send in. If they've switched
		// channels by the time the request resolves we'd otherwise wipe the
		// reply chain they've built up in the *new* channel and toast an
		// error in its UI for a request that originated elsewhere.
		const reqChannelId = channelId;
		try {
			const msg = await api.channels.send(reqChannelId, {
				content,
				reply_to: replyToIds,
				attachments
			});
			if (loadedChannelId !== reqChannelId) return;
			addMessage(msg);
			replyTo = [];
			if (msg.missing === 'MENTION_EVERYONE') {
				toast.info("Sent, but nobody was notified: you don't have permission to mention everyone here.");
			}
		} catch (err) {
			if (loadedChannelId === reqChannelId) {
				toast.error(err instanceof Error ? err.message : 'Failed to send message');
			}
		}
	}


	function handleReply(messageId: string) {
		// Ignore duplicates; append up to MAX_REPLIES total
		if (replyTo.some((r) => r.id === messageId)) return;
		if (replyTo.length >= MAX_REPLIES) {
			toast.error(`You can only reply to ${MAX_REPLIES} messages at a time`);
			return;
		}
		const msg = messageStore.list.find((m) => m.id === messageId);
		if (msg) replyTo = [...replyTo, { id: msg.id, content: msg.content }];
	}

	// Mutation handlers snapshot the channel id before the await so a
	// post-await failure toast surfaces in the channel that issued the
	// request, not whatever channel the user has since switched into.
	// The mutation itself is server-side keyed on the message id, so
	// only the toast surface needs gating.
	async function handleEdit(messageId: string, newContent: string) {
		const reqChannelId = channelId;
		try {
			await api.channels.editMessage(reqChannelId, messageId, newContent);
		} catch {
			if (loadedChannelId === reqChannelId) toast.error('Failed to edit message');
		}
	}

	async function handleDelete(messageId: string) {
		const reqChannelId = channelId;
		try {
			await api.channels.deleteMessage(reqChannelId, messageId);
		} catch {
			if (loadedChannelId === reqChannelId) toast.error('Failed to delete message');
		}
	}

	async function handleClearEmbeds(messageId: string) {
		const reqChannelId = channelId;
		try {
			await api.channels.clearEmbeds(reqChannelId, messageId);
		} catch {
			if (loadedChannelId === reqChannelId) toast.error('Failed to remove embed');
		}
	}

	async function handleReaction(messageId: string, emoji: string) {
		const reqChannelId = channelId;
		try {
			await toggleReaction(reqChannelId, messageId, emoji);
		} catch (err) {
			if (loadedChannelId === reqChannelId) {
				toast.error(err instanceof Error ? err.message : 'Failed to react');
			}
		}
	}

	async function handleTogglePin(messageId: string, nextPinned: boolean) {
		const reqChannelId = channelId;
		try {
			if (nextPinned) await api.channels.pin(reqChannelId, messageId);
			else await api.channels.unpin(reqChannelId, messageId);
		} catch (err) {
			if (loadedChannelId === reqChannelId) {
				toast.error(err instanceof Error ? err.message : 'Failed to toggle pin');
			}
		}
	}

	function jumpToMessage(id: string) {
		const el = document.querySelector(`[data-message-id="${CSS.escape(id)}"]`);
		if (el && el instanceof HTMLElement) {
			el.scrollIntoView({ behavior: 'smooth', block: 'center' });
			el.classList.add('ring-2', 'ring-primary', 'ring-offset-2', 'ring-offset-background');
			setTimeout(() => {
				el.classList.remove('ring-2', 'ring-primary', 'ring-offset-2', 'ring-offset-background');
			}, 1500);
		}
	}

	/**
	 * Jump that works even for a message that isn't loaded yet (the common
	 * case for a search hit deeper in history). If it's already on screen we
	 * scroll straight to it; otherwise we page older — reusing the same
	 * older-page fetch as infinite scroll — until the target lands in the
	 * store, then scroll to it. Paging from the present keeps the timeline
	 * contiguous (no gap), so WS appends and scroll-up stay correct. Capped so
	 * a target thousands of messages back gives up gracefully rather than
	 * hammering the API.
	 */
	async function ensureAndJump(id: string) {
		if (document.querySelector(`[data-message-id="${CSS.escape(id)}"]`)) {
			jumpToMessage(id);
			return;
		}
		const chId = channelId;
		stickToBottom = false; // paging older — don't let auto-scroll fight us
		const MAX_PAGES = 10;
		for (let i = 0; i < MAX_PAGES && !messageStore.find(id); i++) {
			if (loadedChannelId !== chId) return;
			const oldest = messageStore.list[0];
			if (!oldest) break;
			let older;
			try {
				older = await api.channels.messages(chId, {
					before: oldest.created_at,
					limit: 50,
					include_deleted: perms.canViewRemovedMessages
				});
			} catch {
				break;
			}
			if (loadedChannelId !== chId) return;
			if (older.length) setCurrentChannel(chId, [...older, ...messageStore.list]);
			if (older.length < 50) {
				hasMoreMessages = false;
				break;
			}
		}
		if (messageStore.find(id)) {
			// Two frames: one for the prepended rows to render, one to settle.
			requestAnimationFrame(() => requestAnimationFrame(() => jumpToMessage(id)));
		}
	}

	// The channel-header icon opens the log over the conversation rather than
	// replacing it — checking who deleted a message should not cost your place
	// in the channel. The sheet's expand button still navigates to the page.
	let auditSheetOpen = $state(false);
</script>

<div class="flex min-h-0 min-w-0 flex-1">
	{#if isVoice}
		<VoiceRoomView {channelId} {channelName} />
	{:else}
	<div class="flex min-h-0 min-w-0 flex-1 flex-col">
		<!-- Channel header -->
		<div class="flex h-12 shrink-0 items-center justify-between border-b border-border px-4">
			{#if thread}
				<ThreadHeader {thread} {serverId} parentName={channelInfo?.name ?? ''} />
			{:else}
			<div class="flex min-w-0 items-center gap-2">
				<Hash class="h-5 w-5 text-muted-foreground" />
				<span class="font-semibold text-foreground">{channelName || 'channel'}</span>
				{#if channelTopic}
					<span class="text-xs text-muted-foreground">|</span>
					<span class="truncate text-xs text-muted-foreground">{channelTopic}</span>
				{/if}
			</div>
			{/if}
			<div class="flex items-center gap-2">
				{#if !thread}
					<Tooltip.Root>
						<Tooltip.Trigger>
							{#snippet child({ props })}
								<button
									{...props}
									onclick={() => (showThreads = true)}
									aria-label="Threads"
									class="flex size-11 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground motion-safe:active:scale-95"
								>
									<MessagesSquare class="h-5 w-5" />
								</button>
							{/snippet}
						</Tooltip.Trigger>
						<Tooltip.Content side="bottom">Threads</Tooltip.Content>
					</Tooltip.Root>
				{/if}
				<Tooltip.Root>
					<Tooltip.Trigger>
						{#snippet child({ props })}
							<button
								{...props}
								onclick={() => (showSearch = true)}
								aria-label="Search messages"
								class="flex size-11 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground motion-safe:active:scale-95"
							>
								<Search class="h-5 w-5" />
							</button>
						{/snippet}
					</Tooltip.Trigger>
					<Tooltip.Content side="bottom">Search messages</Tooltip.Content>
				</Tooltip.Root>
				<Tooltip.Root>
					<Tooltip.Trigger>
						{#snippet child({ props })}
							<button
								{...props}
								onclick={() => (showPins = true)}
								aria-label="Pinned messages"
								class="flex size-11 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground motion-safe:active:scale-95"
							>
								<Pin class="h-5 w-5" />
							</button>
						{/snippet}
					</Tooltip.Trigger>
					<Tooltip.Content side="bottom">Pinned messages</Tooltip.Content>
				</Tooltip.Root>
				{#if perms.canViewRemovedMessages}
					<Tooltip.Root>
						<Tooltip.Trigger>
							{#snippet child({ props })}
								<button
									{...props}
									onclick={() => (showRemoved = !showRemoved)}
									aria-label={showRemoved ? 'Hide removed messages' : 'Show removed messages'}
									class="flex size-11 shrink-0 items-center justify-center rounded transition-colors motion-safe:active:scale-95 {showRemoved
										? 'bg-amber-500/15 text-amber-500 hover:bg-amber-500/25'
										: 'text-muted-foreground hover:text-foreground'}"
								>
									{#if showRemoved}
										<Eye class="h-5 w-5" />
									{:else}
										<EyeOff class="h-5 w-5" />
									{/if}
								</button>
							{/snippet}
						</Tooltip.Trigger>
						<Tooltip.Content side="bottom">
							{showRemoved ? 'Hide removed messages' : 'Show removed messages'}
						</Tooltip.Content>
					</Tooltip.Root>
				{/if}
				{#if perms.canViewAuditLog}
					<Tooltip.Root>
						<Tooltip.Trigger>
							{#snippet child({ props })}
								<button
									{...props}
									onclick={() => (auditSheetOpen = true)}
									aria-label="Channel audit log"
									class="flex size-11 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground motion-safe:active:scale-95"
								>
									<ScrollText class="h-5 w-5" />
								</button>
							{/snippet}
						</Tooltip.Trigger>
						<Tooltip.Content side="bottom">Channel audit log</Tooltip.Content>
					</Tooltip.Root>
				{/if}
				<Tooltip.Root>
					<Tooltip.Trigger>
						{#snippet child({ props })}
							<button
								{...props}
								onclick={toggleMembers}
								aria-label="Toggle member list"
								class="flex size-11 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground motion-safe:active:scale-95"
							>
								<Users class="h-5 w-5" />
							</button>
						{/snippet}
					</Tooltip.Trigger>
					<Tooltip.Content side="bottom">Toggle member list</Tooltip.Content>
				</Tooltip.Root>
			</div>
		</div>

		<!-- Messages -->
		<div class="flex-1 overflow-y-auto" bind:this={messagesContainer} onscroll={handleScroll}>
			{#if loadingOlder}
				<div class="py-2 text-center text-xs text-muted-foreground">Loading older messages...</div>
			{/if}

			{#snippet startedFrom()}
				{#if rootMessage && !hasMoreMessages}
					<div class="border-b border-border py-3">
						<MessageItem message={rootMessage} isOwn={false} onReply={() => {}} still />
					</div>
				{/if}
			{/snippet}

			{#if visibleMessages.length === 0 && thread}
				{@render startedFrom()}
				<p class="px-4 py-6 text-sm text-muted-foreground">No messages in this thread yet.</p>
			{:else if visibleMessages.length === 0}
				<div class="flex h-full flex-col items-center justify-center gap-2">
					<Hash class="h-10 w-10 text-muted-foreground/30" />
					<p class="text-sm font-medium text-foreground">Welcome to #{channelName || 'channel'}</p>
					<p class="text-xs text-muted-foreground">This is the beginning of the channel. Say something!</p>
				</div>
			{:else}
				<div bind:this={messagesInner} class="flex min-h-full flex-col justify-end py-4">
					{@render startedFrom()}
					{#each groupedMessages as { msg: message, grouped }, idx (message.id)}
						{@const msgDate = new Date(message.created_at).toDateString()}
						{@const prevDate = idx > 0 ? new Date(groupedMessages[idx - 1].msg.created_at).toDateString() : null}
						{#if msgDate !== prevDate}
							<div class="relative my-4 flex items-center justify-center">
								<div class="absolute inset-0 flex items-center"><div class="w-full border-t border-border"></div></div>
								<span class="relative bg-background px-3 text-xs font-medium text-muted-foreground">
									{formatDateLabel(new Date(message.created_at))}
								</span>
							</div>
						{/if}
						<MessageItem
							{message}
							{grouped}
							isOwn={message.sender_id === auth.identity?.did}
							serverOwnerId={serverState.activeServerOwnerId}
							canModerate={perms.canManageMessages}
							onReply={handleReply}
							onEdit={handleEdit}
							onDelete={handleDelete}
							onReact={handleReaction}
							onClearEmbeds={handleClearEmbeds}
							onTogglePin={handleTogglePin}
							{threadHref}
							onStartThread={canStartThreads ? () => (threadFrom = message.id) : undefined}
							onReport={(messageId) => openReport({ kind: 'message', channelId, messageId })}
						/>
					{/each}
				</div>
			{/if}

		</div>

		{#if typingStore.users.length > 0}
			{@const names = typingStore.users.map((did) => displayName(getProfile(did), did))}
			<div class="px-4 py-1 text-xs text-muted-foreground">
				{names.join(', ')} {names.length === 1 ? 'is' : 'are'} typing...
			</div>
		{/if}

		<MessageInput
			{channelId}
			channelName={thread ? thread.name : `#${channelName || 'channel'}`}
			{replyTo}
			onSend={handleSend}
			onRemoveReply={(id) => (replyTo = replyTo.filter((r) => r.id !== id))}
			disabled={!canSendHere}
			disabledReason={timeoutUntil && timeoutLeft.seconds > 0
				? `A moderator timed you out until ${new Date(timeoutUntil).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}. You can still read.`
				: undefined}
			waitSeconds={slowMode.seconds}
			noFilesReason={perms.canInChannel(scopeId, Permissions.ATTACH_FILES)
				? undefined
				: "You don't have permission to attach files in this channel"}
			onCreatePoll={perms.canInChannel(scopeId, Permissions.CREATE_POLLS)
				? () => (showPoll = true)
				: undefined}
		/>
	</div>
	{/if}

	<!-- Members panel is rendered in SwipeLayout's right pane (drawer on
	     mobile, always-visible column on desktop) via setPageMembers above. -->
</div>

{#snippet membersDrawer()}
	<MemberList
		{serverId}
		serverOwnerId={serverState.activeServerOwnerId}
		canManageRoles={perms.canManageRoles}
	/>
{/snippet}

<PinsPanel
	open={showPins}
	{channelId}
	canModerate={perms.canManageMessages}
	{showRemoved}
	onClose={() => (showPins = false)}
	onJump={ensureAndJump}
/>

{#if threadFrom}
	<ThreadDialog
		target={{ messageId: threadFrom, channelId, href: threadHref }}
		onClose={() => (threadFrom = null)}
	/>
{/if}

{#if showThreads}
	<ThreadsPanel {channelId} href={threadHref} onClose={() => (showThreads = false)} />
{/if}

{#if showPoll}
	<PollDialog {channelId} onClose={() => (showPoll = false)} />
{/if}

<SearchDialog
	open={showSearch}
	{serverId}
	currentChannelId={channelId}
	onClose={() => (showSearch = false)}
	onJump={ensureAndJump}
/>

{#if auditSheetOpen}
	<AuditLogSheet {serverId} {channelId} onClose={() => (auditSheetOpen = false)} />
{/if}
