<script lang="ts">
	import { Search, Bell, BellOff, Phone, PhoneOff, MessageSquare, Ban, EyeOff } from '@lucide/svelte';
	import { Button } from '@slyng/ui/button';
	import { getNotifications, setLevel } from '@slyng/app-core/stores/notifications.svelte';
	import { toast } from 'svelte-sonner';
	import * as Avatar from '@slyng/ui/avatar';
	import MessageItem from '@slyng/ui/fragments/message-item.svelte';
	import MessageInput from '@slyng/ui/fragments/message-input.svelte';
	import ProfileHoverCard from '@slyng/ui/fragments/profile-hover-card.svelte';
	import { onDestroy } from 'svelte';
	import { deleteMessage, editMessage, sendMessage } from '@slyng/app-core/signing/actions';
	import { api } from '@slyng/app-core/api';
	import { toggleReaction } from '@slyng/app-core/reactions';
	import { goto } from '$app/navigation';
	import { WsOp } from '@slyng/types';
	import {
		conversationName,
		getConversations,
		loadConversations
	} from '@slyng/app-core/stores/conversations.svelte';
	import { getChannelUsersFor, getVoiceState } from '@slyng/app-core/voice/voice-state.svelte';
	import { joinVoiceChannel, leaveVoiceChannel } from '@slyng/app-core/voice/livekit-engine';
	import DashboardButton from '../fragments/dashboards/dashboard-button.svelte';
	import DmRequest from '../fragments/dm-request.svelte';
	import GroupAvatar from '../fragments/group-avatar.svelte';
	import GroupDialog from '../fragments/group-dialog.svelte';
	import VoiceRoomView from '../fragments/voice-room-view.svelte';
	import ConversationEncryption from '../fragments/conversation-encryption.svelte';
	import SearchPanel from '../fragments/message-search/search-panel.svelte';
	import ConversationBots from '../fragments/conversation-bots.svelte';
	import EncryptionNotice from '../fragments/encryption-notice.svelte';
	import type { Attachment } from '@slyng/app-core/upload/upload-client';
	import { getDevices } from '@slyng/app-core/encryption/devices.svelte';
	import {
		editEncrypted,
		getSecurity,
		isMisdated,
		loadSecurity,
		openMessageRows,
		recheckSecurity,
		sendEncrypted
	} from '@slyng/app-core/encryption/conversation-security.svelte';
	import { onWsEvent, subscribeChannels, unsubscribeChannels } from '@slyng/app-core/stores/ws.svelte';
	import {
		setCurrentChannel,
		getMessages,
		addMessage,
		loadNewer,
		showAround,
		updateMessage
	} from '@slyng/app-core/stores/messages.svelte';
	import {
		closeSearch,
		getMessageSearch,
		openSearch,
		setSearchScope,
		type SearchMessage
	} from '@slyng/app-core/stores/message-search.svelte';
	import { IsMobile } from '@slyng/ui/sidebar';
	import { setTypingChannel, getTyping } from '@slyng/app-core/stores/typing.svelte';
	import { resolveProfile, displayName, federatedHandle, getProfile } from '@slyng/app-core/stores/profiles.svelte';
	import { setActiveChannelForUnread } from '@slyng/app-core/stores/unread.svelte';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import { getRelations } from '@slyng/app-core/stores/relations.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import { formatDateLabel } from '@slyng/app-core/utils/date';
	import { page } from '$app/state';

	const auth = getAuth();
	const relations = getRelations();
	const channelId = $derived(page.params.channelId ?? '');

	const conversations = getConversations();
	const conversation = $derived(conversations.find(channelId));
	const group = $derived(conversation?.type === 'group' ? conversation : undefined);
	const otherDid = $derived(conversation?.other_user_id ?? null);
	const otherInstance = $derived(
		conversation?.other_user_instance_url ??
			(otherDid ? (relations.instanceFor(otherDid) ?? null) : null)
	);
	let groupOpen = $state(false);

	/**
	 * Nothing is shown until it is known whether this is a request, or a
	 * stranger's pictures could load first.
	 */
	const isRequest = $derived(!!conversation && conversation.state !== 'accepted');
	let notFound = $state(false);
	$effect(() => {
		const id = channelId;
		notFound = false;
		if (!id || conversation) return;
		let left = false;
		let retry: ReturnType<typeof setTimeout> | undefined;
		const look = () =>
			loadConversations().then(
				() => {
					if (!left && !conversations.find(id)) notFound = true;
				},
				() => {
					if (!left) retry = setTimeout(look, 5000);
				}
			);
		// The sidebar loads the list too, so only step in if that didn't work.
		if (conversations.loaded) void look();
		else retry = setTimeout(look, 5000);
		return () => {
			left = true;
			clearTimeout(retry);
		};
	});

	const devices = getDevices();
	const security = $derived(group ? undefined : getSecurity(channelId));
	const encrypted = $derived(!!security?.encrypted);
	let securityError = $state<string | null>(null);

	const search = getMessageSearch();
	/** Too narrow for the chat and a column of results next to each other. */
	const isNarrow = new IsMobile(1024);
	$effect(() => {
		// Not before it is known, or encrypted messages would be left out.
		if (channelId && conversation && (group || security)) {
			setSearchScope({ conversation: channelId, encrypted });
		}
	});
	const people = $derived(
		(group
			? group.participants.map((p) => p.user_id)
			: [auth.identity?.did, otherDid].filter((did) => !!did).map(String)
		).map((did) => ({ did, name: displayName(getProfile(did), did) }))
	);
	const canSearch = $derived(!!conversation && !isRequest && (!!group || !!security));

	$effect(() => {
		const id = channelId;
		securityError = null;
		if (!id || group) return;
		let retry: ReturnType<typeof setTimeout> | undefined;
		let left = false;
		const load = () =>
			loadSecurity(id).catch((err) => {
				if (left) return;
				securityError = err instanceof Error ? err.message : 'Unknown error';
				retry = setTimeout(load, 5000);
			});
		load();
		return () => {
			left = true;
			clearTimeout(retry);
		};
	});
	/** Nothing may go out before it is clear whether it has to be encrypted. */
	const cantSend = $derived.by(() => {
		if (group) return null;
		if (!security) return securityError ? `Couldn't check encryption: ${securityError}` : 'Loading…';
		if (!security.encrypted) return null;
		if (devices.status !== 'ready') return 'This device has to be approved before you can write here.';
		if (security.changed) return `Accept ${otherName}'s new security code to write to them.`;
		return security.peerReady ? null : `${otherName} has to open the new version of Slyng first.`;
	});

	const MAX_REPLIES = 5;
	let replyTo = $state<{ id: string; content: string }[]>([]);
	let messagesContainer: HTMLDivElement | undefined = $state();
	let messagesInner: HTMLDivElement | undefined = $state();
	let loadingOlder = $state(false);
	let hasMoreMessages = $state(true);
	let stickToBottom = $state(true);
	const STICK_SLOP_PX = 60;

	const messageStore = getMessages();
	const typingStore = getTyping();

	let loadedChannelId: string | null = null;
	/** The first page, which a jump has to wait for. */
	let loading: Promise<void> | undefined;
	// Track the channel topic we last subscribed to so a fast DM-switch
	// (or component teardown) can drop the stale sub before opening the
	// next one. Without this, every visited DM keeps generating WS
	// traffic against this socket for the rest of the session.
	let subscribedChannelId: string | null = null;

	async function loadChannel(chId: string) {
		if (loadedChannelId === chId) return;
		loadedChannelId = chId;
		setCurrentChannel(chId, [], false);
		hasMoreMessages = true;
		replyTo = [];
		stickToBottom = true;
		if (subscribedChannelId && subscribedChannelId !== chId) {
			unsubscribeChannels([subscribedChannelId]);
			subscribedChannelId = null;
		}

		try {
			const msgs = await openMessageRows(await api.channels.messages(chId, { limit: 50 }));
			if (loadedChannelId !== chId) return;
			setCurrentChannel(chId, msgs);
			setTypingChannel(chId);
			setActiveChannelForUnread(chId);
			subscribeChannels([chId]);
			subscribedChannelId = chId;
			hasMoreMessages = msgs.length >= 50;
		} catch (err) {
			if (loadedChannelId === chId) {
				toast.error(err instanceof Error ? err.message : 'Failed to load conversation');
			}
		}
	}

	$effect(() => {
		if (channelId) loading = loadChannel(channelId);
	});

	onDestroy(() => {
		if (subscribedChannelId) {
			unsubscribeChannels([subscribedChannelId]);
			subscribedChannelId = null;
		}
	});

	// Gated on `messageStore.channelId === channelId` so messages from a
	// previously-viewed channel can't leak into this DM's render during
	// the route transition — see server channel-page for the full
	// rationale. Falls back to `[]` until `loadChannel` flips the store
	// to this channel.
	const visibleMessages = $derived(
		messageStore.channelId === channelId
			? messageStore.list.filter((m) => !m.deleted)
			: []
	);

	// Group consecutive messages by the same author inside a 5-minute window
	// (same grouping rule as the server channel page).
	const GROUP_WINDOW_MS = 5 * 60 * 1000;
	const groupedMessages = $derived.by(() => {
		const out: Array<{ msg: (typeof visibleMessages)[number]; grouped: boolean }> = [];
		let prev: (typeof visibleMessages)[number] | undefined;
		for (const m of visibleMessages) {
			const hasReply = Array.isArray(m.reply_to) ? m.reply_to.length > 0 : !!m.reply_to;
			const sameSender = !!prev && prev.sender_id === m.sender_id && prev.via_bot === m.via_bot;
			const withinWindow =
				!!prev &&
				new Date(m.created_at).getTime() - new Date(prev.created_at).getTime() < GROUP_WINDOW_MS;
			out.push({ msg: m, grouped: sameSender && withinWindow && !hasReply && !prev?.encrypted === !m.encrypted && !isMisdated(m) });
			prev = m;
		}
		return out;
	});

	// Auto-scroll on new messages when user is anchored near the bottom.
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

	$effect(() => {
		if (!messagesInner || !messagesContainer) return;
		const ro = new ResizeObserver(() => {
			if (!messagesContainer) return;
			if (stickToBottom) messagesContainer.scrollTop = messagesContainer.scrollHeight;
		});
		ro.observe(messagesInner);
		ro.observe(messagesContainer);
		return () => ro.disconnect();
	});

	let loadingNewer = false;
	async function showNewer() {
		if (loadingNewer) return;
		loadingNewer = true;
		await loadNewer(channelId).catch(() => toast.error('Failed to load newer messages'));
		loadingNewer = false;
	}

	/** Leave the older part of the history for the newest messages. */
	async function backToNewest() {
		loadedChannelId = null;
		await (loading = loadChannel(channelId));
	}

	async function handleScroll() {
		if (!messagesContainer) return;
		const distFromBottom =
			messagesContainer.scrollHeight - messagesContainer.scrollTop - messagesContainer.clientHeight;
		stickToBottom = distFromBottom <= STICK_SLOP_PX && !messageStore.behind;
		if (messageStore.behind && distFromBottom < 100) await showNewer();

		if (messagesContainer.scrollTop < 100) await loadOlder();
	}

	async function loadOlder() {
		const oldest = messageStore.list[0];
		if (loadingOlder || !hasMoreMessages || !oldest) return;
		loadingOlder = true;
		// Snapshot the channel id so a fast DM-switch mid-fetch
		// can't commit older messages onto the new channel.
		const reqChannelId = channelId;
		try {
			const older = await openMessageRows(
				await api.channels.messages(reqChannelId, { before: oldest.created_at, limit: 50 })
			);
			if (loadedChannelId === reqChannelId) {
				if (older.length < 50) hasMoreMessages = false;
				if (older.length > 0) {
					const prevHeight = messagesContainer?.scrollHeight ?? 0;
					setCurrentChannel(
						reqChannelId,
						[...older, ...messageStore.list],
						true,
						messageStore.behind
					);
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
		loadingOlder = false;
	}

	async function openResult({ id }: SearchMessage) {
		if (isNarrow.current) closeSearch();
		const from = channelId;
		await loading;
		if (from !== channelId) return;
		if (!messageStore.find(id)) {
			try {
				stickToBottom = false;
				const around = await showAround(from, id);
				if (loadedChannelId !== from) return;
				if (!around) return void toast.error('This message was deleted');
				hasMoreMessages = around.older;
			} catch (err) {
				toast.error(err instanceof Error ? err.message : "Couldn't open the message");
				return;
			}
		}
		stickToBottom = false;
		// After the scroll that keeps the view still while older ones are added.
		requestAnimationFrame(() =>
			requestAnimationFrame(() => {
				const row = document.querySelector(`[data-message-id="${CSS.escape(id)}"]`);
				row?.scrollIntoView({ block: 'center' });
				row?.classList.add('bg-accent');
				setTimeout(() => row?.classList.remove('bg-accent'), 1500);
			})
		);
	}

	/** The other person may have turned encryption on without us hearing of it. */
	async function nowEncrypted(id: string) {
		if (group) return false;
		return (await recheckSecurity(id).catch(() => false)) && id === channelId;
	}

	async function handleSend(
		content: string,
		replyToIds?: string[],
		attachments?: Attachment[]
	) {
		const reqChannelId = channelId;
		const plain = !encrypted;
		try {
			const msg = !plain
				? await sendEncrypted(reqChannelId, {
						text: content,
						reply_to: replyToIds ?? [],
						attachments: attachments ?? []
					})
				: await sendMessage(
						{ channel: reqChannelId },
						{ content, reply_to: replyToIds, attachments }
					);
			if (loadedChannelId !== reqChannelId) return;
			if (messageStore.behind) await backToNewest();
			else addMessage(msg);
			replyTo = [];
		} catch (err) {
			if (plain && (await nowEncrypted(reqChannelId)) && !attachments?.length) {
				return handleSend(content, replyToIds, attachments);
			}
			// Surface the real reason (DM policy / block / etc.) — the backend
			// returns a user-facing message for canDM rejections.
			if (loadedChannelId === reqChannelId) {
				toast.error(err instanceof Error ? err.message : 'Failed to send message');
			}
		}
	}


	function handleReply(messageId: string) {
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
	async function handleEdit(messageId: string, newContent: string) {
		const reqChannelId = channelId;
		const plain = !encrypted;
		try {
			const message = messageStore.list.find((m) => m.id === messageId);
			if (encrypted && message) updateMessage(await editEncrypted(message, newContent));
			else {
				await editMessage(
					{ channel: reqChannelId },
					message ?? { id: messageId },
					newContent
				);
			}
		} catch (err) {
			if (plain && (await nowEncrypted(reqChannelId))) return handleEdit(messageId, newContent);
			if (loadedChannelId === reqChannelId) {
				toast.error(err instanceof Error ? err.message : 'Failed to edit message');
			}
		}
	}

	async function handleDelete(messageId: string) {
		const reqChannelId = channelId;
		try {
			await deleteMessage({ channel: reqChannelId }, messageId, true);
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

	// Taken out of the group, or left it in another tab.
	onDestroy(
		onWsEvent(WsOp.GROUP_UPDATE, (data) => {
			const { channel_id, removed } = data as { channel_id: string; removed?: boolean };
			if (!removed || channel_id !== channelId) return;
			toast.info('You are no longer in this group');
			void goto('/channels/@me');
		})
	);

	const voice = getVoiceState();
	const inCall = $derived(voice.channelId === channelId);
	const callers = $derived(getChannelUsersFor(channelId));
	async function toggleCall() {
		if (!inCall && conversation?.awaiting) {
			toast.info(`You can call ${otherName} once they accept your message`);
			return;
		}
		try {
			await (inCall ? leaveVoiceChannel() : joinVoiceChannel(channelId));
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't join the call");
		}
	}

	// Profile of the other participant for the header. Falls back to the
	// local relations cache when the DM list didn't carry an instance URL
	// (shouldn't happen — backend always attaches it — but defensive).
	const otherProfile = $derived(
		otherDid ? resolveProfile(otherDid, otherInstance ?? undefined) : null
	);
	const otherName = $derived(conversation ? conversationName(conversation) : 'Direct Message');
	const encryptionBlocker = $derived(
		otherProfile?.automated === 'bot'
			? "This is a bot. Bots can't read encrypted messages, so encryption can't be turned on here."
			: conversation?.awaiting
				? `You can turn on encryption once ${otherName} accepts your message.`
				: undefined
	);
	const otherHandle = $derived(otherDid && otherProfile ? federatedHandle(otherProfile, otherDid) : '');

	// Warning banners for the DM peer's relation state. Block + ignore are
	// still rendered per-message by <MessageItem>; these banners give the
	// overall "heads-up, this person is blocked/ignored" context.
	const notifications = getNotifications();
	const muted = $derived(!!channelId && notifications.directLevel(channelId) === 'none');
	async function toggleMute() {
		if (!channelId) return;
		try {
			await setLevel(channelId, muted ? null : 'none');
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't change notifications");
		}
	}

	const isBlocked = $derived(otherDid ? relations.isBlocked(otherDid) : false);
	const isBlockedBy = $derived(otherDid ? relations.isBlockedBy(otherDid) : false);
	const isIgnored = $derived(otherDid ? relations.isIgnored(otherDid) : false);
</script>

<div class="relative flex min-h-0 min-w-0 flex-1">
<div class="flex min-h-0 min-w-0 flex-1 flex-col" inert={search.open && isNarrow.current}>
	<!-- DM header -->
	<div class="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
		{#if otherDid && otherProfile}
			<ProfileHoverCard did={otherDid} instanceUrl={otherInstance ?? undefined}>
				<div class="flex items-center gap-2">
					<Avatar.Root class="h-7 w-7">
						{#if otherProfile.avatar_url}
							<Avatar.Image src={proxied(otherProfile.avatar_url)} alt={otherName} />
						{/if}
						<Avatar.Fallback class="text-xs">
							{otherName.slice(0, 2).toUpperCase()}
						</Avatar.Fallback>
					</Avatar.Root>
					<span class="font-semibold text-foreground">{otherName}</span>
					{#if otherHandle}
						<span class="hidden truncate font-mono text-[11px] text-muted-foreground sm:inline">{otherHandle}</span>
					{/if}
				</div>
			</ProfileHoverCard>
		{:else if group}
			<button
				type="button"
				class="flex min-w-0 items-center gap-2 rounded-md text-left hover:opacity-80"
				onclick={() => (groupOpen = true)}
			>
				<GroupAvatar iconUrl={group.icon_url} class="h-7 w-7" />
				<span class="truncate font-semibold text-foreground">{otherName}</span>
				<span class="shrink-0 text-xs text-muted-foreground">
					{group.participants.length}
					{group.participants.length === 1 ? 'person' : 'people'}
				</span>
			</button>
		{:else}
			<MessageSquare class="h-5 w-5 text-muted-foreground" />
			<span class="font-semibold text-foreground">Direct Message</span>
		{/if}
		<div class="ml-auto"></div>
		{#if security && !group && !isRequest}
			<ConversationEncryption {channelId} name={otherName} {security} blocker={encryptionBlocker} />
		{/if}
		{#if canSearch}
			<Button
				variant="ghost"
				size="icon"
				class="shrink-0"
				aria-label="Search this conversation"
				aria-expanded={search.open}
				onclick={() => (search.open ? closeSearch() : openSearch())}
			>
				<Search class="h-4 w-4" />
			</Button>
		{/if}
		{#if otherProfile?.automated === 'bot'}
			<DashboardButton {channelId} />
		{/if}
		{#if conversation && !isRequest}
		<Button
			variant={inCall ? 'destructive' : 'ghost'}
			size="icon"
			class="shrink-0"
			aria-label={inCall ? 'Leave call' : callers.length ? 'Join call' : 'Start call'}
			onclick={toggleCall}
		>
			{#if inCall}<PhoneOff class="h-4 w-4" />{:else}<Phone class="h-4 w-4" />{/if}
		</Button>
		<Button
			variant="ghost"
			size="icon"
			class="shrink-0"
			aria-pressed={muted}
			aria-label={muted ? 'Turn notifications on' : 'Mute this conversation'}
			onclick={toggleMute}
		>
			{#if muted}<BellOff class="h-4 w-4" />{:else}<Bell class="h-4 w-4" />{/if}
		</Button>
		{/if}
	</div>

	{#if inCall}
		<div class="flex h-2/5 min-h-56 shrink-0 border-b border-border">
			<VoiceRoomView {channelId} channelName={otherName} embedded />
		</div>
	{:else if callers.length}
		<div class="flex items-center gap-3 border-b border-border bg-muted/40 px-4 py-2 text-sm">
			<Phone class="h-4 w-4 shrink-0 text-green-500" />
			<span class="min-w-0 flex-1 truncate">
				In a call: {callers.map((c) => displayName(getProfile(c.user_id), c.user_id)).join(', ')}
			</span>
			<Button size="sm" onclick={toggleCall}>Join</Button>
		</div>
	{/if}

	{#if isBlocked || isBlockedBy}
		<div class="flex items-center gap-2 border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-xs text-destructive">
			<Ban class="h-3.5 w-3.5 shrink-0" />
			<span>
				{isBlocked
					? "You blocked this person, so you can't write to each other. You can undo it on their profile or under Blocked."
					: "This person blocked you, so you can't write to each other."}
			</span>
		</div>
	{:else if isIgnored}
		<div class="flex items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-600 dark:text-amber-400">
			<EyeOff class="h-3.5 w-3.5 shrink-0" />
			<span>You've ignored this user. Their messages still arrive but don't notify.</span>
		</div>
	{/if}

	{#if security?.encrypted}
		<EncryptionNotice {channelId} name={otherName} {security} />
	{/if}

	{#if !conversation}
		<p class="flex flex-1 items-center justify-center p-4 text-sm text-muted-foreground">
			{notFound ? "This conversation isn't available" : 'Loading…'}
		</p>
	{:else if isRequest}
		{#key channelId}<DmRequest {conversation} messages={visibleMessages} />{/key}
	{:else}
	<!-- Messages -->
	<div class="flex-1 overflow-y-auto" bind:this={messagesContainer} onscroll={handleScroll}>
		{#if loadingOlder}
			<div class="py-2 text-center text-xs text-muted-foreground">Loading older messages...</div>
		{/if}

		{#if visibleMessages.length === 0}
			<div class="flex h-full flex-col items-center justify-center gap-2">
				<MessageSquare class="h-10 w-10 text-muted-foreground/30" />
				<p class="text-sm font-medium text-foreground">
					Say hi to {otherName}
				</p>
				<p class="text-xs text-muted-foreground">No messages yet.</p>
			</div>
		{:else}
			<div bind:this={messagesInner} class="flex min-h-full flex-col justify-end py-4">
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
						{encrypted}
						isOwn={message.sender_id === auth.identity?.did}
						onReply={handleReply}
						onEdit={handleEdit}
						onDelete={handleDelete}
						onReact={handleReaction}
						onClearEmbeds={handleClearEmbeds}
					/>
				{/each}
			</div>
		{/if}
	</div>

	{#if messageStore.behind}
		<div class="flex items-center justify-between gap-2 border-t border-border bg-muted/40 px-4 py-1.5 text-sm">
			<span class="text-muted-foreground">You're looking at older messages</span>
			<Button size="sm" variant="outline" onclick={backToNewest}>Go to newest</Button>
		</div>
	{/if}

	{#if typingStore.users.length > 0}
		{@const names = typingStore.users.map((did) => displayName(getProfile(did), did))}
		<div class="px-4 py-1 text-xs text-muted-foreground">
			{names.join(', ')} {names.length === 1 ? 'is' : 'are'} typing...
		</div>
	{/if}

	{#if conversation.awaiting && visibleMessages.length}
		<p class="px-4 py-1 text-xs text-muted-foreground">
			{otherName} gets this as a message request. You can call them once they accept.
		</p>
	{/if}

	{#if !encrypted}<ConversationBots {channelId} />{/if}

	<!-- Files picked before encryption was turned on aren't encrypted, so start afresh. -->
	{#key encrypted}
		<MessageInput
			{channelId}
			channelName={otherName}
			{replyTo}
			encrypt={encrypted}
			disabled={!!cantSend}
			disabledReason={cantSend ?? undefined}
			onSend={handleSend}
			onRemoveReply={(id) => (replyTo = replyTo.filter((r) => r.id !== id))}
		/>
	{/key}
	{/if}
</div>
	{#if search.open && canSearch}
		<SearchPanel
			label="Search this conversation"
			{people}
			{encrypted}
			onOpen={openResult}
		/>
	{/if}
</div>

{#if group && groupOpen}
	{#key group.id}<GroupDialog {group} onClose={() => (groupOpen = false)} />{/key}
{/if}
