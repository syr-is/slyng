<script lang="ts">
	import { ChartBarBig, Plus, Smile, Send, X, FileIcon, ImageIcon, Loader2, Cloud, Reply } from '@lucide/svelte';
	import { tick } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { sendTyping } from '@slyng/app-core/stores/ws.svelte';
	import EmojiPicker from './emoji-picker.svelte';
	import MediaPicker from './media-picker.svelte';
	import SyrUploadPicker from './syr-upload-picker.svelte';
	import MessageEditor from './chat-editor/message-editor.svelte';
	import BotForm from './bot-form.svelte';
	import CommandFields from './chat-editor/command-fields.svelte';
	import CommandSuggestionPopup from './chat-editor/command-suggestion-popup.svelte';
	import { CommandSuggestion } from './chat-editor/command-suggestion.svelte.js';
	import {
		botProfile,
		closeForm,
		commandsIn,
		forgetRun,
		getInteractions,
		loadCommands,
		type CommandEntry,
		type CommandRun,
		type OptionValues
	} from '@slyng/app-core/stores/interactions.svelte';
	import { displayName } from '@slyng/app-core/stores/profiles.svelte';
	import type { ClipItem } from '@slyng/types';
	import { uploadFile, type Attachment, type UploadHandle } from '@slyng/app-core/upload/upload-client';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import { composerEmojiList } from '@slyng/app-core/stores/usable-emojis.svelte';

	const {
		channelId,
		channelName,
		replyTo = [],
		onSend,
		onRemoveReply,
		disabled = false,
		disabledReason,
		waitSeconds = 0,
		encrypt = false,
		noFilesReason,
		onCreatePoll
	}: {
		channelId: string;
		channelName?: string;
		replyTo?: { id: string; content: string }[];
		onSend: (content: string, replyToIds?: string[], attachments?: Attachment[]) => void;
		onRemoveReply?: (id: string) => void;
		disabled?: boolean;
		disabledReason?: string;
		/** Slow mode: seconds until this person may post again. */
		waitSeconds?: number;
		/** Encrypt files, and leave out what would tell somebody else about them. */
		encrypt?: boolean;
		/** Why files can't be attached here, when they can't. */
		noFilesReason?: string;
		/** Leave out where polls can't be posted. */
		onCreatePoll?: () => void;
	} = $props();

	interface PendingUpload {
		id: string;
		file: File;
		handle: UploadHandle;
		progress: number;
		error?: string;
		attachment?: Attachment;
	}

	let lastTypingSent = 0;
	let showEmojiPicker = $state(false);
	let showSyrPicker = $state(false);
	let dragOver = $state(false);
	let editorRef: ReturnType<typeof MessageEditor> | undefined = $state();
	let editorEmpty = $state(true);
	let fileInput: HTMLInputElement | undefined = $state();

	// Uploads in flight + finished local attachments (mix)
	let pending = $state<PendingUpload[]>([]);
	let readyAttachments = $state<Attachment[]>([]); // added via non-upload paths (syr picker, gif picker)

	const hasPending = $derived(pending.some((p) => !p.attachment && !p.error));
	const canSend = $derived(
		!hasPending &&
			(!editorEmpty ||
				readyAttachments.length > 0 ||
				pending.some((p) => !!p.attachment))
	);

	// ── Commands ──
	const interactions = getInteractions();
	const uid = $props.id();
	// The server can't pass on what it can't read, so there are none when encrypted.
	const commandChannel = $derived(encrypt || disabled ? null : channelId);
	let command = $state<{ channelId: string; entry: CommandEntry; initial: OptionValues } | null>(
		null
	);
	const filling = $derived(command?.channelId === channelId ? command : null);
	/** The command as it is now, if the bot changed it meanwhile. */
	const fillingEntry = $derived(
		filling && (commandsIn(channelId).find((e) => e.key === filling.entry.key) ?? filling.entry)
	);
	const suggestion = new CommandSuggestion(
		`${uid}-commands`,
		() => commandChannel,
		({ entry, rest }) => {
			command = {
				channelId,
				entry,
				initial: rest ? { [entry.options[0].name]: rest } : {}
			};
		}
	);

	$effect(() => {
		if (commandChannel) void loadCommands(commandChannel);
	});

	/** Back to the text it was picked from. */
	async function leaveCommand() {
		command = null;
		suggestion.dismiss();
		await tick();
		editorRef?.focus();
	}
	async function commandSent() {
		command = null;
		editorRef?.clear();
		await tick();
		editorRef?.focus();
	}
	function runAgain(run: CommandRun) {
		forgetRun(run.id);
		command = { channelId, entry: run.entry, initial: run.values };
	}

	// `oninput` fires after the editor doc changes — keystrokes, paste, IME,
	// autocomplete. Fire typing on the first input, then throttle so we don't
	// flood the WS.
	function handleInput() {
		suggestion.type(editorRef?.getText() ?? '');
		if (commandChannel && suggestion.typing) return;
		const now = Date.now();
		// Re-arm faster than the receiver's 3.5s auto-clear so sustained
		// typers stay lit; new typers light up immediately.
		if (now - lastTypingSent > 2000) {
			sendTyping(channelId);
			lastTypingSent = now;
		}
	}

	function submit() {
		if (!canSend || waitSeconds > 0) return;
		const text = editorRef?.getMarkdown() ?? '';
		const finishedUploads = pending.filter((p) => !!p.attachment).map((p) => p.attachment!);
		const attachments = [...finishedUploads, ...readyAttachments];
		onSend(text, replyTo.map((r) => r.id), attachments);
		editorRef?.clear();
		pending = [];
		// After sending, any new keystroke should immediately re-fire typing.
		lastTypingSent = 0;
		readyAttachments = [];
		showEmojiPicker = false;
	}

	// The emoji picker emits a string: a unicode glyph, `:code:` (custom emoji),
	// or `::code::` (sticker). Custom shortcodes become an inline emoji NODE (so
	// the art shows live in the composer); everything else is inserted as text.
	function insertEmoji(token: string) {
		const m = token.match(/^(:{1,2})([a-zA-Z0-9_~+-]+):{1,2}$/);
		if (m) {
			const isSticker = m[1] === '::';
			const code = m[2];
			const entry = composerEmojiList().find((e) => e.shortcode === code);
			if (entry) {
				editorRef?.insertEmoji({ shortcode: code, url: entry.url, isSticker });
				return;
			}
		}
		editorRef?.insertText(token);
	}

	function queueFile(file: File) {
		const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
		const entry: PendingUpload = {
			id,
			file,
			progress: 0,
			handle: uploadFile(file, {
				channelId,
				encrypt,
				onProgress: (p) => {
					const idx = pending.findIndex((x) => x.id === id);
					if (idx < 0) return;
					const next = [...pending];
					next[idx] = { ...next[idx], progress: p };
					pending = next;
				}
			})
		};
		pending = [...pending, entry];

		entry.handle.promise
			.then((attachment) => {
				const idx = pending.findIndex((x) => x.id === id);
				if (idx < 0) return;
				const next = [...pending];
				next[idx] = { ...next[idx], progress: 1, attachment };
				pending = next;
			})
			.catch((err) => {
				const idx = pending.findIndex((x) => x.id === id);
				if (idx < 0) return;
				const next = [...pending];
				next[idx] = { ...next[idx], error: err instanceof Error ? err.message : 'Upload failed' };
				pending = next;
				toast.error(`${file.name}: ${err instanceof Error ? err.message : 'upload failed'}`);
			});
	}

	function removePending(id: string) {
		const entry = pending.find((x) => x.id === id);
		if (entry && !entry.attachment && !entry.error) entry.handle.cancel();
		pending = pending.filter((x) => x.id !== id);
	}

	function removeReady(index: number) {
		readyAttachments = readyAttachments.filter((_, i) => i !== index);
	}

	function handleFilePick(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const files = input.files;
		if (!files) return;
		for (const f of Array.from(files)) queueFile(f);
		input.value = '';
	}

	function handleDrop(e: DragEvent) {
		e.preventDefault();
		dragOver = false;
		const files = e.dataTransfer?.files;
		if (!files) return;
		if (files.length && noFilesReason) return void toast.error(noFilesReason);
		for (const f of Array.from(files)) queueFile(f);
	}

	function handlePaste(e: ClipboardEvent) {
		const items = e.clipboardData?.items;
		if (!items) return;
		let consumed = false;
		for (const item of Array.from(items)) {
			if (item.kind === 'file') {
				const file = item.getAsFile();
				if (file) {
					if (noFilesReason) toast.error(noFilesReason);
					else queueFile(file);
					consumed = true;
				}
			}
		}
		if (consumed) e.preventDefault();
	}

	function handleSyrPicked(attachment: Attachment) {
		readyAttachments = [...readyAttachments, attachment];
	}

	// A Klipy pick → stage the CDN url as an attachment (GIFs/stickers/memes as an
	// image, clips as mp4 video). The picker's Popover closes itself on pick.
	function handleClipPicked(item: ClipItem) {
		const isClip = item.kind === 'clip';
		const url = isClip ? (item.mp4Url ?? item.url) : item.url;
		stageMediaUrl(url, isClip);
	}

	// A pick from the "Saved" tab → one of the user's own hosted GIFs (a local S3
	// url). Stage it the same way as a Klipy pick.
	function handleSavedPicked(item: { url: string; video: boolean }) {
		stageMediaUrl(item.url, item.video);
	}

	function stageMediaUrl(url: string, video: boolean) {
		readyAttachments = [
			...readyAttachments,
			{
				url,
				filename: url.split('/').pop()?.split('?')[0] ?? (video ? 'clip.mp4' : 'gif'),
				mime_type: video ? 'video/mp4' : 'image/gif',
				size: 0
			}
		];
	}

	function formatSize(bytes: number): string {
		if (!bytes) return '';
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}
</script>

{#if disabled}
<div class="flex shrink-0 items-center justify-center border-t border-border px-4 py-3">
	<p class="text-xs text-muted-foreground">{disabledReason ?? 'You do not have permission to send messages in this channel.'}</p>
</div>
{:else}
<div
	class="relative flex {filling ? 'max-h-[60dvh]' : 'max-h-[40vh]'} shrink-0 flex-col border-t border-border px-4 pb-4 pt-2"
	ondragenter={(e) => {
		e.preventDefault();
		dragOver = true;
	}}
	ondragover={(e) => {
		e.preventDefault();
		dragOver = true;
	}}
	ondragleave={(e) => {
		if (e.target === e.currentTarget) dragOver = false;
	}}
	ondrop={handleDrop}
>
	{#if dragOver}
		<div
			class="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-lg border-2 border-dashed border-primary bg-primary/10 text-sm font-medium text-primary"
		>
			{noFilesReason ?? 'Drop files to attach'}
		</div>
	{/if}

	{#each interactions.runsIn(channelId) as run (run.id)}
		{@const bot = displayName(botProfile(run.entry.bot_did), run.entry.bot_did)}
		<div
			role="status"
			class="mb-2 flex min-h-9 items-center gap-2 rounded-md bg-muted/50 px-3 py-1 text-xs text-muted-foreground"
		>
			{#if run.failed}
				<span class="min-w-0 flex-1 break-words">{bot} didn't respond to /{run.entry.name}</span>
				<button
					onclick={() => runAgain(run)}
					class="shrink-0 rounded px-2 py-1 font-medium text-foreground hover:bg-accent tap:py-2.5"
				>
					Try again
				</button>
				<button
					onclick={() => forgetRun(run.id)}
					aria-label="Dismiss"
					class="shrink-0 rounded p-1 hover:bg-accent tap:p-2.5"
				>
					<X class="h-3.5 w-3.5" />
				</button>
			{:else}
				<Loader2 class="h-3 w-3 shrink-0 animate-spin" />
				<span class="min-w-0 break-words">{bot} is working on /{run.entry.name}</span>
			{/if}
		</div>
	{/each}

	{#if filling && fillingEntry}
		{#key filling}
			<CommandFields
				{channelId}
				entry={fillingEntry}
				initial={filling.initial}
				onSent={commandSent}
				onCancel={leaveCommand}
			/>
		{/key}
	{:else}
		<CommandSuggestionPopup {suggestion} />
	{/if}

	<!-- Out of sight while a command is filled in, so what was written is still there after. -->
	<div class={filling ? 'hidden' : 'contents'}>
	{#if replyTo.length > 0}
		<div class="mb-2 flex flex-col gap-1">
			<div class="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
				<span>Replying to {replyTo.length} message{replyTo.length === 1 ? '' : 's'}</span>
				<span class="text-[10px]">{replyTo.length}/5 — click <Reply class="inline h-3 w-3" /> on any message to add another</span>
			</div>
			{#each replyTo as r (r.id)}
				<div class="flex items-center gap-2 rounded-md bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground">
					<Reply class="h-3 w-3 shrink-0" />
					<span class="flex-1 truncate">{r.content || '[attachment]'}</span>
					<button
						onclick={() => onRemoveReply?.(r.id)}
						class="shrink-0 rounded p-0.5 hover:bg-accent"
						title="Remove from reply"
					>
						<X class="h-3 w-3" />
					</button>
				</div>
			{/each}
		</div>
	{/if}

	<!-- Pending + ready attachment tray -->
	{#if pending.length > 0 || readyAttachments.length > 0}
		<div class="mb-2 flex max-h-40 flex-wrap gap-2 overflow-y-auto">
			{#each pending as p (p.id)}
				<div class="group relative flex w-40 items-center gap-2 rounded-md border border-border bg-muted/40 p-2">
					{#if p.file.type.startsWith('image/')}
						{#if p.attachment?.url && !p.attachment.key}
							<img src={proxied(p.attachment.url)} alt="" class="h-10 w-10 rounded object-cover" />
						{:else}
							<ImageIcon class="h-10 w-10 shrink-0 text-muted-foreground" />
						{/if}
					{:else}
						<FileIcon class="h-10 w-10 shrink-0 text-muted-foreground" />
					{/if}
					<div class="min-w-0 flex-1">
						<p class="truncate text-xs font-medium">{p.file.name}</p>
						<p class="text-[10px] text-muted-foreground">{formatSize(p.file.size)}</p>
						{#if p.error}
							<p class="text-[10px] text-destructive">{p.error}</p>
						{:else if p.attachment}
							<p class="text-[10px] text-green-500">Ready</p>
						{:else}
							<div class="mt-1 h-1 w-full overflow-hidden rounded-full bg-muted">
								<div class="h-full bg-primary transition-[width]" style="width: {p.progress * 100}%"></div>
							</div>
						{/if}
					</div>
					{#if !p.attachment && !p.error}
						<Loader2 class="h-3 w-3 shrink-0 animate-spin text-muted-foreground" />
					{/if}
					<button
						onclick={() => removePending(p.id)}
						class="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
						title="Remove"
					>
						<X class="h-3 w-3" />
					</button>
				</div>
			{/each}

			{#each readyAttachments as a, i (a.url)}
				<div class="group relative flex w-40 items-center gap-2 rounded-md border border-border bg-muted/40 p-2">
					{#if a.mime_type.startsWith('image/')}
						<img src={proxied(a.url)} alt="" class="h-10 w-10 rounded object-cover" />
					{:else}
						<FileIcon class="h-10 w-10 shrink-0 text-muted-foreground" />
					{/if}
					<div class="min-w-0 flex-1">
						<p class="truncate text-xs font-medium">{a.filename}</p>
						<p class="text-[10px] text-muted-foreground">{formatSize(a.size)}</p>
					</div>
					<button
						onclick={() => removeReady(i)}
						class="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
						title="Remove"
					>
						<X class="h-3 w-3" />
					</button>
				</div>
			{/each}
		</div>
	{/if}

	<div class="flex items-end gap-2 rounded-lg bg-muted/40 px-3 py-2" onpaste={handlePaste}>
		<input
			type="file"
			multiple
			class="hidden"
			bind:this={fileInput}
			onchange={handleFilePick}
		/>
		<button
			class="flex shrink-0 items-center justify-center pb-0.5 text-muted-foreground hover:text-foreground disabled:opacity-40"
			title={noFilesReason ?? 'Attach file'}
			disabled={!!noFilesReason}
			onclick={() => fileInput?.click()}
		>
			<Plus class="h-5 w-5" />
		</button>

		{#if !encrypt}
			<button
				class="flex shrink-0 items-center justify-center pb-0.5 text-muted-foreground hover:text-foreground disabled:opacity-40"
				title={noFilesReason ?? 'From my syr uploads'}
				disabled={!!noFilesReason}
				onclick={() => (showSyrPicker = true)}
			>
				<Cloud class="h-5 w-5" />
			</button>
		{/if}

		{#if onCreatePoll}
			<button
				class="flex shrink-0 items-center justify-center pb-0.5 text-muted-foreground hover:text-foreground"
				title="Create a poll"
				onclick={onCreatePoll}
			>
				<ChartBarBig class="h-5 w-5" />
			</button>
		{/if}

		<div class="min-h-[24px] flex-1 self-center py-0.5">
			<MessageEditor
				bind:this={editorRef}
				bind:empty={editorEmpty}
				placeholder="Message {channelName || 'channel'}"
				onEnter={submit}
				oninput={handleInput}
				onKey={(e) => suggestion.onKeyDown(e)}
				listId={suggestion.id}
				activeId={suggestion.activeId}
			/>
		</div>

		{#if !encrypt}
			<!-- Flex (not block) so the inline-flex trigger inside doesn't sit on a
			     text baseline — that descender gap is what lifted this icon a few px
			     above the bare-<button> icons either side of it. -->
			<div class="flex shrink-0 items-center justify-center pb-0.5">
				<MediaPicker
					side="top"
					align="end"
					disabled={!!noFilesReason}
					onpick={handleClipPicked}
					onpicksaved={handleSavedPicked}
					triggerClass="size-auto p-0 hover:bg-transparent hover:text-foreground"
					iconClass="size-5"
				/>
			</div>
		{/if}

		<button
			onclick={() => {
				showEmojiPicker = !showEmojiPicker;
			}}
			class="flex shrink-0 items-center justify-center pb-0.5 text-muted-foreground hover:text-foreground"
			title="Emoji"
		>
			<Smile class="h-5 w-5" />
		</button>

		{#if canSend}
			<button
				disabled={waitSeconds > 0}
				onclick={submit}
				class="flex shrink-0 items-center justify-center pb-0.5 text-primary hover:text-primary/80 disabled:opacity-40"
				title="Send"
			>
				<Send class="h-5 w-5" />
			</button>
		{/if}
	</div>

	</div>

	{#if waitSeconds > 0}
		<p class="pt-1.5 text-xs text-muted-foreground">
			Slow mode is on. You can post again in <span class="tabular-nums">{waitSeconds}s</span>.
		</p>
	{/if}

	{#if showEmojiPicker}
		<div class="absolute bottom-full right-4 z-50 mb-2">
			<EmojiPicker
				onSelect={(emoji) => {
					insertEmoji(emoji);
					showEmojiPicker = false;
				}}
				onClose={() => (showEmojiPicker = false)}
			/>
		</div>
	{/if}


	{#if showSyrPicker}
		<SyrUploadPicker
			open={true}
			onPick={handleSyrPicked}
			onClose={() => (showSyrPicker = false)}
		/>
	{/if}
</div>

{/if}

{#if interactions.form?.channelId === channelId}
	{#key interactions.form.id}
		<BotForm open={interactions.form} onClose={closeForm} />
	{/key}
{/if}
