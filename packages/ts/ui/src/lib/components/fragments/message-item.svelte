<script lang="ts">
	import * as Avatar from '@slyng/ui/avatar';
	import { Bot, Flag, MessagesSquare, Reply, Pencil, Trash2, SmilePlus, FileIcon, Pin, PinOff, X, Check, Crown, Eye, EyeOff, Ban, Signature } from '@lucide/svelte';
	import PollCard from './poll-card.svelte';
	import type { Thread, Poll, PollResults } from '@slyng/types';
	import EmojiPicker from './emoji-picker.svelte';
	import ImageLightbox from './image-lightbox.svelte';
	import { resolveProfile, displayName } from '@slyng/app-core/stores/profiles.svelte';
	import { getMembers } from '@slyng/app-core/stores/members.svelte';
	import { getRoles } from '@slyng/app-core/stores/roles.svelte';
	import {
		getMessages,
		removePrivateMessage,
		type ComponentRow,
		type Embed
	} from '@slyng/app-core/stores/messages.svelte';
	import { getAuth } from '@slyng/app-core/stores/auth.svelte';
	import { getRelations } from '@slyng/app-core/stores/relations.svelte';
	import { proxied, formatBytes } from '@slyng/app-core/utils/proxy';
	import ProfileHoverCard from './profile-hover-card.svelte';
	import MessageComponents from './message-components.svelte';
	import MessageEmbed, { embedShows } from './message-embed.svelte';
	import MessageText from './message-text.svelte';
	import SafeMedia from './safe-media.svelte';
	import { IsMobile } from '../ui/sidebar/is-mobile.svelte.js';
	import { getActiveMessageRow, setActiveMessageRow } from './active-message-row.svelte.js';
	import BotBadge from './bot-badge.svelte';
	import SignatureDialog from './signatures/signature-dialog.svelte';
	import { messageSignature } from '@slyng/app-core/signing/signatures.svelte';
	import { getHost } from '@slyng/app-core/host';
	import { toast } from 'svelte-sonner';
	import {
		isMisdated,
		type Unreadable
	} from '@slyng/app-core/encryption/conversation-security.svelte';
	import { downloadFile, showFiles } from '@slyng/app-core/encryption/files.svelte';

	const {
		message,
		isOwn,
		serverOwnerId,
		canModerate = false,
		grouped: closeBehind = false,
		onReply,
		onEdit,
		onDelete,
		onReact,
		onClearEmbeds,
		onTogglePin,
		onReport,
		onStartThread,
		threadHref,
		still = false,
		encrypted = false
	}: {
		message: {
			id: string;
			channel_id?: string;
			poll?: Poll;
			thread?: Thread;
			poll_results?: PollResults;
			poll_mine?: string[];
			sender_id: string;
			via_bot?: string;
			sender_instance_url?: string;
			content: string;
			created_at: string;
			edited_at?: string;
			reply_to?: string[] | string;
			pinned?: boolean;
			deleted?: boolean;
			deleted_at?: string;
			deleted_by?: string;
			attachments?: { url: string; filename: string; mime_type: string; size: number; width?: number; height?: number; key?: string }[];
			encrypted?: unknown;
			unreadable?: Unreadable;
			written_at?: string;
			embeds?: Embed[];
			components?: ComponentRow[];
			interaction?: { id: string; name: string; user_id: string };
			ephemeral?: boolean;
			reactions?: { value: string; count: number; me: boolean; kind?: string; image_url?: string }[];
		};
		isOwn: boolean;
		serverOwnerId?: string | null;
		canModerate?: boolean;
		/** True when this message should be grouped under the previous message
		 *  (same sender within a short window). Avatar + name + header timestamp
		 *  are hidden; a compact timestamp goes in the left gutter instead. */
		grouped?: boolean;
		onReply: (id: string) => void;
		onEdit?: (id: string, newContent: string) => void;
		onDelete?: (id: string) => void;
		onReact?: (messageId: string, emoji: string) => void;
		onClearEmbeds?: (id: string) => void;
		onTogglePin?: (id: string, nextPinned: boolean) => void;
		onReport?: (id: string) => void;
		onStartThread?: () => void;
		threadHref?: (threadId: string) => string;
		/** Shown for context, with nothing to do to it. */
		still?: boolean;
		/** The conversation is, so a message that isn't gets a label. */
		encrypted?: boolean;
	} = $props();

	const UNREADABLE: Record<Unreadable, string> = {
		device: "This device can't open encrypted messages yet.",
		key: "This device wasn't given the key to this message.",
		code: 'Accept their new security code to read this message.',
		forged: "This message couldn't be verified, so it isn't shown."
	};

	const senderIsOwner = $derived(!!serverOwnerId && message.sender_id === serverOwnerId);
	const canDelete = $derived(isOwn || canModerate);

	const profile = $derived(resolveProfile(message.sender_id, message.sender_instance_url));
	const senderAvatar = $derived(proxied(profile.avatar_url));

	const memberStore = getMembers();
	const roleStore = getRoles();

	// Prefer server nickname → profile display_name → DID prefix
	const senderName = $derived.by(() => {
		const member = memberStore.list.find((m) => m.user_id === message.sender_id);
		const nickname = (member as any)?.nickname as string | undefined;
		return nickname || displayName(profile, message.sender_id);
	});
	const senderColor = $derived.by(() => {
		const member = memberStore.list.find((m) => m.user_id === message.sender_id);
		if (!member?.role_ids?.length) return null;
		const ids = member.role_ids.map((r) => String(r));
		// roles store is sorted highest-position first
		const colored = roleStore.list.find((r) => ids.includes(r.id) && r.color);
		return colored?.color ?? null;
	});

	const time = $derived(
		new Date(message.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
	);
	// Full timestamp for hover tooltips on the gutter timestamp shown in
	// grouped messages — the short "HH:MM" is visible, full context on hover.
	const fullTime = $derived(new Date(message.created_at).toLocaleString());

	const embeds = $derived(message.embeds?.filter(embedShows) ?? []);
	/** The bot that did this for them. Bots that do are always on this site. */
	const through = $derived.by(() => {
		const did = message.via_bot;
		return did ? displayName(resolveProfile(did, getHost() || window.location.origin), did) : null;
	});
	const fromBot = $derived(profile.automated === 'bot' || !!message.interaction);
	// "Teo used /play" sits above the name, so the name has to be there.
	const grouped = $derived(closeBehind && !message.interaction);

	// Resolve parent messages so we can render a preview for each.
	// Server stores `reply_to` as an array; accept legacy single-string too.
	const messagesStore = getMessages();
	const replyIds = $derived<string[]>(
		Array.isArray(message.reply_to)
			? message.reply_to
			: message.reply_to
				? [message.reply_to]
				: []
	);
	const parentMessages = $derived(
		replyIds.map((id) => ({ id, msg: messagesStore.find(id) }))
	);

	function parentName(senderId: string, senderInstanceUrl?: string): string {
		const member = memberStore.list.find((m) => m.user_id === senderId);
		const nickname = (member as any)?.nickname as string | undefined;
		const profile = resolveProfile(senderId, senderInstanceUrl);
		return nickname || displayName(profile, senderId);
	}

	const auth = getAuth();
	function personName(did: string): string {
		const instance =
			did === auth.identity?.did
				? auth.identity.syr_instance_url
				: (memberStore.list.find((m) => m.user_id === did)?.syr_instance_url ??
					relations.instanceFor(did));
		return parentName(did, instance);
	}

	function scrollToParent(id: string) {
		const el = document.querySelector(`[data-message-id="${CSS.escape(id)}"]`);
		if (el && el instanceof HTMLElement) {
			el.scrollIntoView({ behavior: 'smooth', block: 'center' });
			el.classList.add('ring-2', 'ring-primary', 'ring-offset-2', 'ring-offset-background');
			setTimeout(() => {
				el.classList.remove('ring-2', 'ring-primary', 'ring-offset-2', 'ring-offset-background');
			}, 1500);
		}
	}

	// Image lightbox
	let lightboxOpen = $state(false);
	let lightboxIndex = $state(0);
	const files = showFiles(() => message.attachments ?? []);
	const attachments = $derived((message.attachments ?? []).map((a) => ({ ...a, ...files.view(a) })));
	const imageAttachments = $derived(
		attachments.flatMap((a) => (a.shown && a.url ? [{ ...a, url: a.url }] : []))
	);
	async function download(index: number) {
		const file = message.attachments?.[index];
		try {
			if (file) await downloadFile(file);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't open this file");
		}
	}
	// Pictures from embeds come after the attached ones.
	const pictures = $derived([
		...imageAttachments,
		...embeds.flatMap((e) =>
			e.image_url ? [{ url: e.image_url, filename: e.title ?? 'Picture', mime_type: 'image/' }] : []
		)
	]);
	function openLightbox(att: { url?: string }) {
		const idx = pictures.findIndex((a) => a.url === att.url);
		lightboxIndex = idx >= 0 ? idx : 0;
		lightboxOpen = true;
	}

	// `showActions` is OR'd from a desktop-only hover flag and a shared
	// "active row" rune on touch — only one mobile row can have its bar
	// open at any time. The mouseenter/mouseleave handlers below toggle
	// `hovered`; the tap handler stamps the rune.
	let hovered = $state(false);
	const activeRow = getActiveMessageRow();
	const showActions = $derived(hovered || activeRow.value === message.id);
	let showEmojiPicker = $state(false);
	let editing = $state(false);
	let editContent = $state('');
	let confirmDelete = $state(false);
	let showSignature = $state(false);

	// When the rune moves to a different row (or to null), make sure
	// this row's transient sub-state goes back to neutral too.
	$effect(() => {
		if (activeRow.value !== message.id && !hovered) {
			showEmojiPicker = false;
			confirmDelete = false;
		}
	});

	function startEdit() {
		editContent = message.content;
		editing = true;
	}

	function cancelEdit() {
		editing = false;
		editContent = '';
	}

	function saveEdit() {
		if (editContent.trim() && editContent !== message.content) {
			onEdit?.(message.id, editContent.trim());
		}
		editing = false;
	}

	function handleEditKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveEdit(); }
		if (e.key === 'Escape') cancelEdit();
	}

	// ── Block / ignore rendering ──
	// Block: replace the row with a minimal "Blocked message" placeholder + eye
	// toggle to reveal the original content (with a persistent banner on top).
	// Ignore: render the full message muted with attachments/embeds collapsed
	// behind a "+N attachment" pill. Both are purely render-time concerns —
	// the raw row stays in the store.
	const relations = getRelations();
	const senderBlocked = $derived(relations.isBlocked(message.sender_id));
	const senderIgnored = $derived(relations.isIgnored(message.sender_id));
	let revealedBlocked = $state(false);
	let expandedIgnored = $state(false);

	// On touch devices the action bar can't ride hover. Tap the message
	// body to toggle this row in the shared `activeRow` rune; tapping a
	// child button (react / reply / edit / delete) keeps the bar open
	// and runs the action. Hover still works on desktop because we gate
	// mouseenter/mouseleave on !IsMobile.current.
	const isMobile = new IsMobile();
	function handleRowClick(e: MouseEvent) {
		if (!isMobile.current) return;
		const target = e.target as HTMLElement;
		// Ignore clicks that originated on buttons / links / inputs — the
		// action bar's own controls live inside this same row, and we
		// don't want a Reply tap to also collapse the bar.
		if (target.closest('button, a, input, textarea, [role="button"], [role="menuitem"]')) return;
		setActiveMessageRow(activeRow.value === message.id ? null : message.id);
	}
</script>

<div
	data-message-id={message.id}
	class="group relative px-4 transition-[box-shadow] {message.ephemeral ? 'bg-primary/5' : 'hover:bg-accent/30'} {grouped ? 'py-0.5 mt-0.5' : 'py-1 mt-2'}"
	onmouseenter={() => { if (!isMobile.current) hovered = true; }}
	onmouseleave={() => { if (!isMobile.current) { hovered = false; showEmojiPicker = false; confirmDelete = false; } }}
	onclick={handleRowClick}
>
	{#if replyIds.length > 0}
		<div class="ml-10 mb-0.5 flex flex-col gap-0.5">
			{#each parentMessages as { id, msg } (id)}
				<button
					type="button"
					onclick={() => scrollToParent(id)}
					class="flex max-w-full items-center gap-1.5 text-left text-[11px] text-muted-foreground hover:text-foreground"
				>
					<svg class="h-3 w-3 shrink-0 -translate-y-0.5" viewBox="0 0 12 12" fill="none" aria-hidden="true">
						<path
							d="M2 10 V6 C2 4 3 3 5 3 H10"
							stroke="currentColor"
							stroke-width="1.5"
							stroke-linecap="round"
							stroke-linejoin="round"
						/>
					</svg>
					{#if msg}
						<span class="truncate font-medium">
							{parentName(msg.sender_id, msg.sender_instance_url)}
						</span>
						<span class="shrink-0">·</span>
						<span class="truncate">
							{msg.content || (msg.attachments?.length ? '[attachment]' : msg.unreadable ? '[encrypted]' : '')}
						</span>
						{#if msg.deleted}
							<span
								class="ml-1 shrink-0 rounded bg-destructive/15 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide text-destructive"
								title="This message has been removed"
							>
								removed
							</span>
						{/if}
					{:else}
						<!--
							Parent target not in the local store. Two causes:
							  a) Message already deleted + caller lacks VIEW_REMOVED_MESSAGES
								 → non-privileged tombstone (Block 13 default public view).
							  b) Parent hasn't been paginated-in yet (rare — older than 50 msgs).
							Treat both as "message deleted" from the reader's POV. Harmless
							for case (b) because the moment it paginates in, the reactive
							lookup succeeds and the real preview replaces this.
						-->
						<span class="italic">Message deleted</span>
					{/if}
				</button>
			{/each}
		</div>
	{/if}
	{#if message.interaction && !(senderBlocked && !revealedBlocked)}
		<p class="mb-0.5 ml-10 flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
			<Bot class="h-3 w-3 shrink-0" aria-hidden="true" />
			<span class="truncate">
				<span class="font-medium">{personName(message.interaction.user_id)}</span>
				used /{message.interaction.name}
			</span>
		</p>
	{/if}
	{#if senderBlocked && !revealedBlocked}
		<!-- Blocked placeholder: replace the entire row with a single muted line
			and an eye toggle. Per-message reveal is remembered locally only —
			next mount reverts to hidden. Hover actions are suppressed (nothing
			to react to / reply to from a hidden row). -->
		<div class="flex items-center gap-2 rounded px-2 py-0.5 text-xs text-muted-foreground">
			<Ban class="h-3 w-3 shrink-0" />
			<span class="italic">Blocked message</span>
			<span class="truncate font-mono text-[10px] opacity-70" title={message.sender_id}>
				{message.sender_id.slice(0, 20)}…
			</span>
			<button
				type="button"
				onclick={() => (revealedBlocked = true)}
				class="ml-auto rounded p-0.5 hover:bg-accent hover:text-foreground"
				title="Reveal blocked message"
			>
				<Eye class="h-3.5 w-3.5" />
			</button>
		</div>
	{:else}
	{#if senderBlocked && revealedBlocked}
		<div class="ml-14 mb-0.5 flex items-center gap-1.5 text-[10px] text-destructive/80">
			<Ban class="h-3 w-3" />
			<span>Revealed from a blocked user</span>
			<button
				type="button"
				onclick={() => (revealedBlocked = false)}
				class="ml-1 inline-flex items-center gap-0.5 rounded px-1 py-0.5 hover:bg-accent hover:text-foreground"
				title="Hide again"
			>
				<EyeOff class="h-3 w-3" />
				Hide
			</button>
		</div>
	{/if}
	<div class="flex gap-3 {senderIgnored && !expandedIgnored ? 'opacity-60' : ''}">
		{#if grouped}
			<!-- Grouped: timestamp in the avatar gutter, visible on row hover.
				 Width matches the avatar so the content column stays flush with
				 non-grouped rows in the same group. `whitespace-nowrap` ensures
				 the time never wraps regardless of format (12h "04:07 PM" or
				 24h "16:07"); any sliver of overflow is absorbed by the
				 surrounding gap + row padding. -->
			<div
				class="mt-0.5 flex h-5 w-11 shrink-0 items-start justify-center whitespace-nowrap pt-[2px] text-[10px] text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 tap:opacity-100"
				title={fullTime}
			>
				{time}
			</div>
		{:else}
			<ProfileHoverCard did={message.sender_id} instanceUrl={message.sender_instance_url}>
				<div class="mt-0.5 shrink-0">
					<Avatar.Root class="h-11 w-11">
						{#if senderAvatar}
							<Avatar.Image src={senderAvatar} alt={senderName} />
						{/if}
						<Avatar.Fallback class="text-xs">
							{senderName.slice(0, 2).toUpperCase()}
						</Avatar.Fallback>
					</Avatar.Root>
				</div>
			</ProfileHoverCard>
		{/if}

	<div class="min-w-0 flex-1">
		{#if !grouped}
			<div class="flex items-baseline gap-2">
				<ProfileHoverCard did={message.sender_id} instanceUrl={message.sender_instance_url}>
					<span
						class="flex items-center gap-1 text-sm font-medium text-foreground hover:underline"
						style={senderColor ? `color: ${senderColor}` : ''}
					>
						{senderName}
						{#if senderIsOwner}
							<Crown class="h-3.5 w-3.5 text-amber-500" />
						{/if}
						<BotBadge {profile} />
					</span>
				</ProfileHoverCard>
				{#if through}
					<span class="min-w-0 truncate text-xs text-muted-foreground">through {through}</span>
				{/if}
				<span class="text-[11px] text-muted-foreground" title={fullTime}>{time}</span>
				{#if message.edited_at}
					<span class="text-[10px] text-muted-foreground">(edited)</span>
				{/if}
				{#if encrypted && !message.encrypted}
					<span class="text-[10px] text-muted-foreground">Not encrypted</span>
				{/if}
				{#if message.pinned}
					<Pin class="h-3 w-3 text-muted-foreground" />
				{/if}
			</div>
		{:else if message.edited_at || message.pinned}
			<!-- Tiny inline markers on grouped rows, only if non-default state. -->
			<div class="flex items-center gap-1 text-[10px] text-muted-foreground">
				{#if message.edited_at}<span>(edited)</span>{/if}
				{#if message.pinned}<Pin class="h-3 w-3" />{/if}
			</div>
		{/if}

		{#if message.written_at && isMisdated(message)}
			<p class="text-xs text-amber-600 dark:text-amber-400">
				{senderName}'s device says this was written on {new Date(message.written_at).toLocaleString([], {
					dateStyle: 'medium',
					timeStyle: 'short'
				})}
			</p>
		{/if}

		<!-- Deleted banner — only visible to viewers who can see removed messages
			 AND when the row still carries content (masking happened server-side
			 otherwise). Keeps context that a removed message is displayed. -->
		{#if message.deleted && message.content}
			{@const deleterProfile = resolveProfile(message.deleted_by ?? '', undefined)}
			<p class="mt-1 text-[10px] italic text-destructive/80">
				Removed by {displayName(deleterProfile, message.deleted_by ?? '')}
				{#if message.deleted_at} · {new Date(message.deleted_at).toLocaleString()}{/if}
			</p>
		{/if}

		<!-- Content or edit mode -->
		{#if message.deleted && !message.content}
			{@const deleterProfile = resolveProfile(message.deleted_by ?? '', undefined)}
			<p class="mt-1 text-sm italic text-muted-foreground">
				Message removed
				{#if message.deleted_by}
					by <span class="font-medium">{displayName(deleterProfile, message.deleted_by)}</span>
				{/if}
				{#if message.deleted_at} · {new Date(message.deleted_at).toLocaleString()}{/if}
			</p>
		{:else if message.unreadable}
			<p class="mt-1 text-sm italic text-muted-foreground">{UNREADABLE[message.unreadable]}</p>
		{:else if editing}
			<div class="mt-1 space-y-1">
				<textarea
					bind:value={editContent}
					onkeydown={handleEditKeydown}
					class="w-full resize-none rounded-md border border-input bg-background px-2 py-1 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
					rows={2}
				></textarea>
				<div class="flex items-center gap-1 text-xs text-muted-foreground">
					<span>escape to</span>
					<button onclick={cancelEdit} class="text-primary hover:underline">cancel</button>
					<span>&#x2022; enter to</span>
					<button onclick={saveEdit} class="text-primary hover:underline">save</button>
				</div>
			</div>
		{:else if message.poll && message.channel_id}
			<PollCard
				channelId={message.channel_id}
				messageId={message.id}
				poll={message.poll}
				results={message.poll_results}
				mine={message.poll_mine}
				canEnd={(isOwn || canModerate) && !message.deleted}
			/>
		{:else if message.content}
			<MessageText
				content={message.content}
				senderId={message.sender_id}
				instanceUrl={message.sender_instance_url}
				allowAdd={!isOwn}
			/>
		{/if}

		{#if !message.deleted || message.content}
		{@const attachmentsCount = (message.attachments?.length ?? 0) + embeds.length}
		{#if senderIgnored && !expandedIgnored && attachmentsCount > 0}
			<!-- Ignored: collapse attachments + embeds behind a single pill so the
				row stays compact. Expanded state is per-message + local only. -->
			<button
				type="button"
				onclick={() => (expandedIgnored = true)}
				class="mt-1 inline-flex items-center gap-1 rounded-full border border-dashed border-border bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
				title="Show attachments"
			>
				<Eye class="h-3 w-3" />
				+{attachmentsCount} hidden attachment{attachmentsCount === 1 ? '' : 's'}
			</button>
		{:else}
		<!-- Attachments -->
		{#if message.attachments?.length}
			<div class="mt-1 flex flex-wrap gap-2">
				{#each attachments as attachment, i (i)}
					{#if attachment.shown && !attachment.url}
						<div class="flex h-40 w-56 items-center justify-center rounded-md border border-border bg-muted/50 text-xs text-muted-foreground">
							Decrypting…
						</div>
					{:else if attachment.shown && attachment.mime_type.startsWith('image/')}
						<div
							role="button"
							tabindex="0"
							onclick={() => openLightbox(attachment)}
							onkeydown={(e) => { if (e.key === 'Enter') openLightbox(attachment); }}
							class="block max-w-sm cursor-zoom-in overflow-hidden rounded-md border border-border"
						>
							<SafeMedia
								src={attachment.url}
								alt={attachment.filename}
								as="img"
								class="block max-h-[300px]"
							/>
						</div>
					{:else if attachment.shown}
						<div
							role="button"
							tabindex="0"
							onclick={() => openLightbox(attachment)}
							onkeydown={(e) => { if (e.key === 'Enter') openLightbox(attachment); }}
							class="block max-w-sm cursor-zoom-in overflow-hidden rounded-md border border-border bg-black"
						>
							<SafeMedia src={attachment.url} as="video" class="block max-h-[300px]" />
						</div>
					{:else if attachment.key}
						<button
							type="button"
							onclick={() => download(i)}
							class="flex self-start items-center gap-2 rounded-md border border-border bg-muted/50 px-3 py-2 text-sm hover:bg-muted"
						>
							<FileIcon class="h-4 w-4 text-muted-foreground" />
							<span class="truncate text-foreground">{attachment.filename}</span>
							<span class="shrink-0 text-xs text-muted-foreground">{formatBytes(attachment.size)}</span>
						</button>
					{:else}
						<a
							href={attachment.url}
							target="_blank"
							rel="noopener"
							class="flex items-center gap-2 rounded-md border border-border bg-muted/50 px-3 py-2 text-sm hover:bg-muted"
						>
							<FileIcon class="h-4 w-4 text-muted-foreground" />
							<span class="truncate text-foreground">{attachment.filename}</span>
							<span class="shrink-0 text-xs text-muted-foreground">
								{formatBytes(attachment.size)}
							</span>
						</a>
					{/if}
				{/each}
			</div>
		{/if}

		<!-- Embeds -->
		{#if embeds.length}
			<div class="mt-1 space-y-1">
				{#each embeds as embed, i (i)}
					<MessageEmbed
						{embed}
						{fromBot}
						senderId={message.sender_id}
						instanceUrl={message.sender_instance_url}
						onClear={isOwn && onClearEmbeds ? () => onClearEmbeds(message.id) : undefined}
						onOpenImage={(url) => openLightbox({ url })}
					/>
				{/each}
			</div>
		{/if}

		{/if}

		{#if message.components?.length && message.channel_id}
			<MessageComponents
				channelId={message.channel_id}
				messageId={message.id}
				rows={message.components}
				disabled={message.deleted || still}
			/>
		{/if}

		<!-- Reactions -->
		{#if message.reactions?.length}
			<div class="mt-1 flex flex-wrap gap-1">
				{#each message.reactions as reaction (reaction.value)}
					<button
						onclick={() => onReact?.(message.id, reaction.value)}
						aria-pressed={reaction.me}
						aria-label="{reaction.value}, {reaction.count} {reaction.count === 1
							? 'reaction'
							: 'reactions'}"
						class="flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition-colors
							{reaction.me
							? 'border-primary/50 bg-primary/10 text-primary'
							: 'border-border bg-muted/50 text-muted-foreground hover:bg-muted'}"
					>
						{#if reaction.kind === 'custom_emoji' && reaction.image_url}
							<img src={proxied(reaction.image_url)} alt={reaction.value} class="h-4 w-4 object-contain" />
						{:else}
							<span>{reaction.value}</span>
						{/if}
						<span>{reaction.count}</span>
					</button>
				{/each}
			</div>
		{/if}
		{#if message.thread && threadHref}
			<a
				href={threadHref(message.thread.id)}
				class="mt-1 inline-flex max-w-full items-center gap-2 rounded-md border border-border bg-muted/40 px-2.5 py-1.5 text-sm hover:bg-muted"
			>
				<MessagesSquare class="h-4 w-4 shrink-0 text-muted-foreground" />
				<span class="truncate font-medium">{message.thread.name}</span>
				<span class="shrink-0 text-xs text-muted-foreground">
					{message.thread.message_count}
					{message.thread.message_count === 1 ? 'message' : 'messages'}
				</span>
			</a>
		{/if}
		{/if}
		{#if message.ephemeral && message.channel_id}
			{@const channelId = message.channel_id}
			<p class="mt-1 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
				<EyeOff class="h-3 w-3 shrink-0" aria-hidden="true" />
				Only you can see this
				<button
					type="button"
					onclick={() => removePrivateMessage(channelId, message.id)}
					class="rounded px-1 text-primary underline-offset-2 hover:underline tap:min-h-11 tap:px-2"
				>
					Dismiss
				</button>
			</p>
		{/if}
	</div>

	<!-- Hover actions — hidden once a message is removed (can't react to or re-delete) -->
	{#if showActions && !editing && !message.deleted && !message.ephemeral && !still}
		<div class="absolute -top-3 right-4 flex items-center gap-0.5 rounded-md border border-border bg-card p-0.5 shadow-sm">
			{#if !message.unreadable}
			<button onclick={() => (showEmojiPicker = !showEmojiPicker)} class="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground" title="React">
				<SmilePlus class="h-4 w-4" />
			</button>
			<button onclick={() => onReply(message.id)} class="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground" title="Reply">
				<Reply class="h-4 w-4" />
			</button>
			{/if}
			{#if onStartThread && !message.thread}
				<button onclick={onStartThread} class="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground" title="Start a thread">
					<MessagesSquare class="h-4 w-4" />
				</button>
			{/if}
			{#if isOwn && onEdit && !message.poll && !message.unreadable}
				<button onclick={startEdit} class="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground" title="Edit">
					<Pencil class="h-4 w-4" />
				</button>
			{/if}
			{#if canModerate && onTogglePin}
				<button
					onclick={() => onTogglePin?.(message.id, !message.pinned)}
					class="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
					title={message.pinned ? 'Unpin' : 'Pin'}
				>
					{#if message.pinned}
						<PinOff class="h-4 w-4" />
					{:else}
						<Pin class="h-4 w-4" />
					{/if}
				</button>
			{/if}
			{#if message.channel_id}
				<button onclick={() => (showSignature = true)} class="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground" title="Who signed this">
					<Signature class="h-4 w-4" />
				</button>
			{/if}
			{#if !isOwn && onReport}
				<button onclick={() => onReport(message.id)} class="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground" title="Report to moderators">
					<Flag class="h-4 w-4" />
				</button>
			{/if}
			{#if canDelete && onDelete}
				{#if confirmDelete}
					<button onclick={() => { onDelete?.(message.id); confirmDelete = false; }} class="rounded p-1 text-destructive hover:bg-destructive/20" title="Confirm delete">
						<Check class="h-4 w-4" />
					</button>
					<button onclick={() => (confirmDelete = false)} class="rounded p-1 text-muted-foreground hover:bg-accent" title="Cancel">
						<X class="h-4 w-4" />
					</button>
				{:else}
					<button onclick={() => (confirmDelete = true)} class="rounded p-1 text-muted-foreground hover:bg-destructive/20 hover:text-destructive" title="Delete">
						<Trash2 class="h-4 w-4" />
					</button>
				{/if}
			{/if}
		</div>

		{#if showEmojiPicker}
			<div class="absolute -top-3 right-4 z-50 mt-8">
				<EmojiPicker
					onSelect={(emoji) => { onReact?.(message.id, emoji); showEmojiPicker = false; }}
					onClose={() => (showEmojiPicker = false)}
				/>
			</div>
		{/if}
	{/if}
	</div>
	{/if}
</div>

{#if lightboxOpen && pictures.length > 0}
	<ImageLightbox
		open={true}
		items={pictures}
		startIndex={lightboxIndex}
		onClose={() => (lightboxOpen = false)}
	/>
{/if}

{#if showSignature && message.channel_id}
	{@const channelId = message.channel_id}
	<SignatureDialog
		person={senderName}
		load={() => messageSignature(channelId, message.id)}
		onClose={() => (showSignature = false)}
	/>
{/if}
