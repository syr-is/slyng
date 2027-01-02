<script lang="ts">
	import { goto } from '$app/navigation';
	import type { Snippet } from 'svelte';
	import { originHost } from '@slyng/app-core/utils/proxy';
	import { appPath, isOurs } from '@slyng/app-core/stores/integrations.svelte';
	import { askBeforeLeaving } from '@slyng/app-core/stores/leaving.svelte';
	import { isTrusted } from '@slyng/app-core/stores/trusted-domains.svelte';

	const {
		href,
		class: className = 'text-primary hover:underline',
		children
	}: {
		href: string;
		class?: string;
		children: Snippet;
	} = $props();

	function follow(e: MouseEvent | KeyboardEvent) {
		const page = appPath(href);
		// The browser opens it in a new tab.
		if (page && (e.metaKey || e.ctrlKey || e.shiftKey)) return;
		e.preventDefault();
		if (page) return void goto(page);
		if (isOurs(href) || isTrusted(originHost(href))) {
			window.open(href, '_blank', 'noopener,noreferrer');
			return;
		}
		askBeforeLeaving(href);
	}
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
