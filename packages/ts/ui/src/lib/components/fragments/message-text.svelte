<script lang="ts">
	import { renderEmojiMap } from '@slyng/app-core/stores/usable-emojis.svelte';
	import { renderEmojis, isStickerOnly, isEmojiOnly } from '@slyng/app-core/utils/emoji-render';
	import { renderInlineMarkdown } from '../../markdown.js';
	import EmojiChip from './emoji-chip.svelte';
	import MentionChip from './mention-chip.svelte';
	import SafeLink from './safe-link.svelte';

	const {
		content,
		senderId,
		instanceUrl,
		allowAdd = false,
		class: className = 'text-sm text-foreground/90'
	}: {
		content: string;
		senderId: string;
		instanceUrl?: string;
		/** Offer to add the sender's emoji to your own. */
		allowAdd?: boolean;
		class?: string;
	} = $props();

	// Inline markdown + emoji/sticker rendering. Emoji resolve against the SENDER's
	// own hosted set unioned with the viewer's accessible server emoji (so a server
	// emoji used in a DM still resolves for a fellow member).
	const tokens = $derived(renderEmojis(content, renderEmojiMap(senderId, instanceUrl)));
	const stickerOnly = $derived(isStickerOnly(tokens));
	const emojiOnly = $derived(isEmojiOnly(tokens));
</script>

<p class="whitespace-pre-wrap {stickerOnly ? 'flex flex-wrap gap-1' : className}">
	{#each tokens as token, i (i)}
		{#if token.kind === 'text'}
			<!-- Inline markdown (bold/italic/code/strike). Emoji and links are
			     already carved into their own tokens; only prose reaches here.
			     Sanitized in renderInlineMarkdown. -->
			<span>{@html renderInlineMarkdown(token.value)}</span>
		{:else if token.kind === 'link'}
			<SafeLink href={token.url} class="text-primary hover:underline"
				>{#if token.label}{@html renderInlineMarkdown(token.label)}{:else}{token.url}{/if}</SafeLink
			>
		{:else if token.kind === 'mention'}
			<MentionChip did={token.did} />
		{:else if token.kind === 'emoji'}
			<EmojiChip
				shortcode={token.shortcode}
				url={token.entry.url}
				size={emojiOnly ? 'big' : 'inline'}
				{allowAdd}
			/>
		{:else if token.kind === 'sticker'}
			<EmojiChip shortcode={token.shortcode} url={token.entry.url} size="sticker" {allowAdd} />
		{:else}
			<span class="text-muted-foreground">
				{token.sticker ? '::' : ':'}{token.shortcode}{token.sticker ? '::' : ':'}
			</span>
		{/if}
	{/each}
</p>
