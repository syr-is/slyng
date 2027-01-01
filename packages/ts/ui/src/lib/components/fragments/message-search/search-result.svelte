<script lang="ts">
	import * as Avatar from '@slyng/ui/avatar';
	import { ChartBar, FileIcon, Film, Hash, Music, Pin } from '@lucide/svelte';
	import { showFiles } from '@slyng/app-core/encryption/files.svelte';
	import type { SearchMessage } from '@slyng/app-core/stores/message-search.svelte';
	import { displayName, getProfile, resolveProfile } from '@slyng/app-core/stores/profiles.svelte';
	import { getRelations } from '@slyng/app-core/stores/relations.svelte';
	import { formatBytes, proxied } from '@slyng/app-core/utils/proxy';
	import BotBadge from '../bot-badge.svelte';
	import ThroughBot from '../through-bot.svelte';
	import SafeMedia from '../safe-media.svelte';

	const {
		message,
		words,
		plain = false,
		onOpen
	}: {
		message: SearchMessage;
		words: string;
		/** The others here are encrypted, and this one isn't. */
		plain?: boolean;
		onOpen: () => void;
	} = $props();

	const MAX_FILES = 4;
	const relations = getRelations();
	const profile = $derived(resolveProfile(message.sender_id, message.sender_instance_url));
	const name = $derived(displayName(profile, message.sender_id));
	/** As in the chat, where their messages are folded away. */
	const blocked = $derived(relations.isBlocked(message.sender_id));

	const files = showFiles(() => (blocked ? [] : (message.attachments ?? [])));
	const attachments = $derived(
		blocked ? [] : (message.attachments ?? []).map((a) => ({ ...a, ...files.view(a) }))
	);

	/** Names instead of IDs, and the words that were looked for marked. */
	const parts = $derived.by(() => {
		const text = message.content.replace(/<@(everyone|did:[^\s<>]+)>/g, (_, did: string) =>
			did === 'everyone' ? '@everyone' : `@${displayName(getProfile(did), did)}`
		);
		const wanted = words.trim().toLowerCase();
		const lower = text.toLowerCase();
		// A few letters change length in lower case, and then the places don't fit.
		if (!wanted || lower.length !== text.length) return [{ text, hit: false }];
		const out: { text: string; hit: boolean }[] = [];
		let from = 0;
		for (let at = lower.indexOf(wanted); at >= 0; at = lower.indexOf(wanted, from)) {
			// Far down in a long message: start shortly before it.
			const start = !out.length && at > 120 ? at - 60 : from;
			out.push({ text: (start > from ? '…' : '') + text.slice(start, at), hit: false });
			from = at + wanted.length;
			out.push({ text: text.slice(at, from), hit: true });
		}
		return [...out, { text: text.slice(from), hit: false }];
	});
	const time = $derived(
		new Date(message.written_at ?? message.created_at).toLocaleString([], {
			dateStyle: 'medium',
			timeStyle: 'short'
		})
	);
	const iconFor = (mime: string) =>
		mime.startsWith('video/') ? Film : mime.startsWith('audio/') ? Music : FileIcon;
</script>

<li class="relative rounded-md px-2 py-2.5 hover:bg-accent/50 has-focus-visible:bg-accent/50">
	<div class="flex gap-3">
		<Avatar.Root class="h-8 w-8 shrink-0">
			{#if profile.avatar_url}<Avatar.Image src={proxied(profile.avatar_url)} alt="" />{/if}
			<Avatar.Fallback class="text-xs">{name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
		</Avatar.Root>
		<div class="min-w-0 flex-1">
			<!-- Covers the whole row, so that pictures in it can have buttons of their own. -->
			<button
				type="button"
				onclick={onOpen}
				class="block w-full text-left outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring"
			>
				<span class="flex min-w-0 items-center gap-1.5">
					<span class="truncate text-sm font-medium text-foreground">{name}</span>
					<BotBadge {profile} />
					<ThroughBot bot={message.via_bot} />
					{#if message.pinned}
						<Pin class="h-3 w-3 shrink-0 text-muted-foreground" aria-label="Pinned" />
					{/if}
				</span>
				<span class="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
					{#if message.channel_name}
						<Hash class="h-3 w-3 shrink-0" />
						<span class="truncate">{message.channel_name}</span>
						<span aria-hidden="true">·</span>
					{/if}
					<span class="shrink-0">{time}</span>
					{#if plain}
						<span aria-hidden="true">·</span>
						<span class="shrink-0">Not encrypted</span>
					{/if}
				</span>
				{#if blocked}
					<span class="mt-1 block text-sm text-muted-foreground italic">
						Message from someone you blocked
					</span>
				{:else if message.content}
					<span class="mt-1 line-clamp-4 text-sm break-words whitespace-pre-wrap text-foreground/90"
						>{#if message.poll}<ChartBar
								class="mr-1 inline h-3.5 w-3.5 text-muted-foreground"
							/>{/if}{#each parts as part, i (i)}{#if part.hit}<mark
									class="rounded-sm bg-primary/20 text-foreground">{part.text}</mark
								>{:else}{part.text}{/if}{/each}</span
					>
				{/if}
			</button>
			{#if attachments.length}
				<div class="mt-2 flex flex-wrap gap-2">
					{#each attachments.slice(0, MAX_FILES) as file, i (i)}
						{#if file.mime_type.startsWith('image/') && file.shown}
							{#if file.url}
								<SafeMedia
									src={file.url}
									alt={file.filename}
									class="h-24 max-w-full rounded-md object-cover"
								/>
							{/if}
						{:else}
							{@const Icon = iconFor(file.mime_type)}
							<span
								class="flex max-w-full items-center gap-2 rounded-md border border-border bg-background px-2 py-1.5 text-xs"
							>
								<Icon class="h-4 w-4 shrink-0 text-muted-foreground" />
								<span class="truncate">{file.filename}</span>
								<span class="shrink-0 text-muted-foreground">{formatBytes(file.size)}</span>
							</span>
						{/if}
					{/each}
					{#if attachments.length > MAX_FILES}
						<span class="self-center text-xs text-muted-foreground">
							and {attachments.length - MAX_FILES} more
						</span>
					{/if}
				</div>
			{/if}
		</div>
	</div>
</li>
