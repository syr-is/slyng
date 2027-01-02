<script lang="ts">
	import type { Snippet } from 'svelte';
	import { openLink } from './open-link';

	const {
		href,
		class: className = 'text-primary hover:underline',
		children
	}: {
		href: string;
		class?: string;
		children: Snippet;
	} = $props();

	const follow = (e: MouseEvent | KeyboardEvent) => openLink(e, href);
</script>

<a
	{href}
	rel="noopener noreferrer"
	target="_blank"
	class={className}
	onclick={follow}
	onkeydown={(e) => {
		if (e.key === 'Enter' || e.key === ' ') follow(e);
	}}
>
	{@render children()}
</a>
