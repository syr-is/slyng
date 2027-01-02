<script lang="ts">
	// What a post says. Whatever is in it was made safe in `post-html.ts`.
	import { getAllContexts, mount, unmount } from 'svelte';
	import { openLink } from '../open-link';
	import { renderPlain, renderPost } from './post-html';
	import PostMention from './post-mention.svelte';

	const {
		text,
		type = 'markdown',
		class: className = ''
	}: {
		text: string;
		/** `plain` is for descriptions, which aren't Markdown. */
		type?: 'markdown' | 'html' | 'plain';
		class?: string;
	} = $props();

	const context = getAllContexts();

	function show(text: string, type: 'markdown' | 'html' | 'plain') {
		return (host: HTMLElement) => {
			const { nodes, mentions } = type === 'plain' ? renderPlain(text) : renderPost(text, type);
			host.replaceChildren(nodes);
			const mounted = mentions.map(({ el, ...props }) => {
				el.textContent = '';
				return mount(PostMention, { target: el, props, context });
			});
			return () => {
				for (const mention of mounted) void unmount(mention);
			};
		};
	}

	function follow(e: MouseEvent) {
		const a = e.target instanceof Element ? e.target.closest('a') : null;
		const href = a?.getAttribute('href');
		// Links of the app are the router's, and a mention has its own.
		if (href && !href.startsWith('/') && !e.defaultPrevented) openLink(e, a?.href ?? href);
	}
</script>

<!-- The links in it are what is pressed, also with the keyboard. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
	class="post-body [overflow-wrap:anywhere] {type === 'plain' ? 'whitespace-pre-wrap' : ''} {className}"
	onclick={follow}
	{@attach show(text, type)}
></div>

<style>
	.post-body {
		line-height: 1.65;
	}
	.post-body > :global(:first-child) {
		margin-top: 0;
	}
	.post-body > :global(:last-child) {
		margin-bottom: 0;
	}
	.post-body :global(:is(h1, h2, h3, h4, h5, h6)) {
		font-weight: 600;
		line-height: 1.3;
		margin: 0.9em 0 0.4em;
	}
	.post-body :global(h1) {
		font-size: 1.5em;
		font-weight: 700;
	}
	.post-body :global(h2) {
		font-size: 1.25em;
	}
	.post-body :global(p) {
		margin: 0.7em 0;
	}
	.post-body :global(:is(ul, ol)) {
		margin: 0.7em 0;
		padding-left: 1.5em;
	}
	.post-body :global(ul) {
		list-style: disc;
	}
	.post-body :global(ol) {
		list-style: decimal;
	}
	.post-body :global(blockquote) {
		border-left: 3px solid var(--border);
		padding-left: 1em;
		color: var(--muted-foreground);
		margin: 0.8em 0;
	}
	.post-body :global(pre) {
		background: var(--muted);
		border-radius: 0.75rem;
		padding: 0.8em 1em;
		overflow-x: auto;
		font-size: 0.9em;
	}
	.post-body :global(code) {
		font-family: ui-monospace, monospace;
		font-size: 0.9em;
	}
	.post-body :global(table) {
		display: block;
		overflow-x: auto;
	}
	.post-body :global(:is(td, th)) {
		border: 1px solid var(--border);
		padding: 0.3em 0.6em;
	}
	.post-body :global(:is(img, video)) {
		max-width: 100%;
		max-height: 32rem;
		border-radius: 0.75rem;
		margin: 0.8em 0;
	}
	/* The theme's main colour is close to that of text. */
	.post-body :global(a[href]) {
		color: oklch(0.5 0.13 245);
	}
	:global(.dark) .post-body :global(a[href]) {
		color: oklch(0.75 0.13 235);
	}
	.post-body :global(a[href]:hover) {
		text-decoration: underline;
	}
	.post-body :global(hr) {
		border: none;
		border-top: 1px solid var(--border);
		margin: 1.2em 0;
	}
</style>
