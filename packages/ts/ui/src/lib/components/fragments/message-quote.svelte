<script lang="ts">
	// What a message answers, in one line that can be pressed to go there.
	import { Reply } from '@lucide/svelte';
	import type { MessageData } from '@slyng/app-core/stores/messages.svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import { fileKind } from './file-kind';
	import ThroughBot from './through-bot.svelte';

	const {
		message,
		name,
		hidden = false,
		onOpen
	}: {
		/** Undefined if it is gone, or further back than what has been loaded. */
		message?: MessageData;
		name: string;
		/** From someone blocked. */
		hidden?: boolean;
		onOpen: () => void;
	} = $props();

	const files = $derived(hidden ? [] : (message?.attachments ?? []));
	const picture = $derived(
		files.find((file) => !file.key && /^image\/(?!svg)/.test(file.mime_type))
	);
	const kind = $derived(files.length && !picture ? fileKind(files[0].filename) : null);
	const text = $derived.by(() => {
		if (message?.content) return message.content;
		if (message?.unreadable) return 'Encrypted message';
		if (message?.poll) return message.poll.question;
		if (!files.length) return '';
		const [{ filename, mime_type }] = files;
		if (files.length > 1) return `${files.length} files`;
		if (mime_type.startsWith('image/')) return 'Picture';
		return mime_type.startsWith('video/') ? 'Video' : filename;
	});
</script>

<button
	type="button"
	class="mt-1 mb-1 flex min-h-8 w-fit max-w-full min-w-0 items-center gap-2 overflow-hidden rounded-lg bg-muted/60 pr-3 text-left text-[13px] text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring tap:min-h-11"
	onclick={onOpen}
>
	{#if picture}
		<img
			src={proxied(picture.url)}
			alt=""
			loading="lazy"
			class="size-8 shrink-0 object-cover tap:size-11"
		/>
	{:else if kind}
		<span
			class="flex h-8 shrink-0 items-center px-2 text-[10px] font-semibold tap:h-11 {kind.color}"
			>{kind.label}</span
		>
	{:else}
		<Reply class="ml-2.5 size-3.5 shrink-0" aria-hidden="true" />
	{/if}
	{#if hidden}
		<span class="italic">Blocked message</span>
	{:else if message}
		<span class="max-w-[40%] shrink-0 truncate font-medium text-foreground">{name}</span>
		<ThroughBot bot={message.via_bot} />
		<span class="min-w-0 truncate">{text}</span>
		{#if message.deleted}
			<span class="shrink-0 text-xs text-destructive">Removed</span>
		{/if}
	{:else}
		<span class="italic">Message deleted</span>
	{/if}
</button>
