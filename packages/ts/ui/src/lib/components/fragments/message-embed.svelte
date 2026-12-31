<script lang="ts" module>
	import type { Embed } from '@slyng/app-core/stores/messages.svelte';

	/** Whether there is anything in it to show. */
	export const embedShows = (e: Embed) =>
		!!(e.title || e.description || e.image_url || e.author_name || e.footer || e.fields?.length);
</script>

<script lang="ts">
	import { X } from '@lucide/svelte';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import MessageText from './message-text.svelte';
	import SafeLink from './safe-link.svelte';
	import SafeMedia from './safe-media.svelte';

	const {
		embed,
		senderId,
		instanceUrl,
		fromBot = false,
		onClear,
		onOpenImage
	}: {
		embed: Embed;
		senderId: string;
		instanceUrl?: string;
		/** Written by a bot, not read off a page someone linked to. */
		fromBot?: boolean;
		onClear?: () => void;
		onOpenImage?: (url: string) => void;
	} = $props();

	const color = $derived(/^#[0-9a-f]{6}$/i.test(embed.color ?? '') ? embed.color : null);
	const time = $derived.by(() => {
		const at = embed.timestamp ? new Date(embed.timestamp) : null;
		if (!at || Number.isNaN(at.getTime())) return null;
		return at.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
	});
</script>

<div
	class="relative w-fit max-w-md min-w-0 rounded-md border-l-4 border-primary bg-muted/30 p-3 [overflow-wrap:anywhere]"
	style={color ? `border-left-color: ${color}` : ''}
>
	{#if onClear}
		<button
			onclick={onClear}
			class="absolute right-1 top-1 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-destructive group-hover:opacity-100 tap:opacity-100"
			title="Remove embed"
		>
			<X class="h-3.5 w-3.5" />
		</button>
	{/if}
	{#if embed.site_name}
		<div class="text-[11px] text-muted-foreground">{embed.site_name}</div>
	{/if}
	<div class="flex items-start gap-3">
		<div class="min-w-0 flex-1">
			{#if embed.author_name}
				<div class="mb-1 flex items-center gap-1.5 text-xs font-medium">
					{#if embed.author_icon_url}
						<img
							src={proxied(embed.author_icon_url)}
							alt=""
							loading="lazy"
							class="h-5 w-5 shrink-0 rounded-full object-cover"
						/>
					{/if}
					<span class="min-w-0">{embed.author_name}</span>
				</div>
			{/if}
			{#if embed.title && embed.url}
				<SafeLink href={embed.url} class="text-sm font-medium text-primary hover:underline">
					{embed.title}
				</SafeLink>
			{:else if embed.title}
				<span class="text-sm font-medium text-foreground">{embed.title}</span>
			{/if}
			{#if embed.description && fromBot}
				<MessageText
					content={embed.description}
					{senderId}
					{instanceUrl}
					class="mt-0.5 text-sm text-foreground/90"
				/>
			{:else if embed.description}
				<p class="mt-0.5 line-clamp-3 text-xs text-muted-foreground">{embed.description}</p>
			{/if}
		</div>
		{#if fromBot && embed.thumbnail_url}
			<img
				src={proxied(embed.thumbnail_url)}
				alt=""
				loading="lazy"
				class="size-16 shrink-0 rounded object-cover sm:size-20"
			/>
		{/if}
	</div>
	{#if embed.fields?.length}
		<dl class="mt-2 flex flex-wrap gap-x-4 gap-y-2">
			{#each embed.fields as field, i (i)}
				<div class={field.inline ? 'min-w-24 flex-1' : 'basis-full'}>
					<dt class="text-xs font-medium">{field.name}</dt>
					<dd>
						<MessageText
							content={field.value}
							{senderId}
							{instanceUrl}
							class="text-xs text-muted-foreground"
						/>
					</dd>
				</div>
			{/each}
		</dl>
	{/if}
	{#if embed.embed_url}
		<div class="mt-2 aspect-video max-w-md overflow-hidden rounded">
			<iframe
				src={embed.embed_url}
				title={embed.title ?? 'Video'}
				class="h-full w-full"
				frameborder="0"
				allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
				allowfullscreen
			></iframe>
		</div>
	{:else if embed.thumbnail_url && !fromBot}
		<img src={proxied(embed.thumbnail_url)} alt="" class="mt-2 max-h-40 rounded" />
	{/if}
	{#if embed.image_url}
		{@const url = embed.image_url}
		<div
			role="button"
			tabindex="0"
			aria-label="Open picture"
			onclick={() => onOpenImage?.(url)}
			onkeydown={(e) => {
				if (e.key === 'Enter') onOpenImage?.(url);
			}}
			class="mt-2 block w-fit max-w-full cursor-zoom-in overflow-hidden rounded"
		>
			<SafeMedia src={url} as="img" class="block max-h-[300px] max-w-full" />
		</div>
	{/if}
	{#if embed.footer || time}
		<p class="mt-2 text-[11px] text-muted-foreground">
			{[embed.footer, time].filter(Boolean).join(' · ')}
		</p>
	{/if}
</div>
