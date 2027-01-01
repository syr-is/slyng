<script lang="ts" generics="Tab extends string">
	// Settings pages: the list of sections beside the content, or on a phone in
	// the drawer that opens with a swipe from the left.
	import type { Component, Snippet } from 'svelte';
	import { ArrowLeft, BookOpen, Menu } from '@lucide/svelte';
	import { Button } from '@slyng/ui/button';
	import { IsMobile } from '@slyng/ui/sidebar';
	import { setPageNav, setPane } from '@slyng/ui/fragments/swipe-layout';

	const {
		title,
		tabs,
		active,
		onSelect,
		onBack,
		wide = false,
		top,
		children
	}: {
		title: string;
		tabs: { id: Tab; label: string; icon: Component<{ class?: string }>; danger?: boolean }[];
		active: Tab;
		onSelect: (tab: Tab) => void;
		onBack: () => void;
		wide?: boolean;
		/** Above every one of the pages. */
		top?: Snippet;
		children: Snippet;
	} = $props();

	const isMobile = new IsMobile();

	$effect(() => {
		if (!isMobile.current) return;
		setPageNav(nav);
		return () => setPageNav(undefined);
	});

	function select(tab: Tab) {
		setPane('main');
		onSelect(tab);
	}
	function back() {
		setPane('main');
		onBack();
	}
</script>

{#snippet nav()}
	<aside class="flex h-full w-full flex-col border-r border-border bg-sidebar">
		<div class="flex h-12 shrink-0 items-center gap-2 border-b border-sidebar-border px-3">
			<Button variant="ghost" size="icon" onclick={back} title="Back">
				<ArrowLeft class="h-4 w-4" />
			</Button>
			<span class="truncate text-sm font-semibold">{title}</span>
		</div>
		<nav class="flex-1 space-y-0.5 overflow-y-auto p-2" aria-label={title}>
			{#each tabs as tab (tab.id)}
				{@const Icon = tab.icon}
				<button
					onclick={() => select(tab.id)}
					aria-current={active === tab.id ? 'page' : undefined}
					class="flex w-full items-center gap-2 rounded-md px-2 py-2.5 text-left text-sm transition-colors md:py-1.5
						{active === tab.id
						? 'bg-sidebar-accent text-sidebar-accent-foreground font-medium'
						: 'text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground'}
						{tab.danger ? 'text-destructive/80 hover:text-destructive' : ''}"
				>
					<Icon class="h-4 w-4 shrink-0" />
					<span class="truncate">{tab.label}</span>
				</button>
			{/each}
		</nav>
		<a
			href="https://docs.slyng.gg"
			target="_blank"
			rel="noopener"
			class="m-2 flex items-center gap-2 rounded-md px-2 py-2.5 text-sm text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground md:py-1.5"
		>
			<BookOpen class="h-4 w-4 shrink-0" />
			Help and docs
		</a>
	</aside>
{/snippet}

<div class="flex min-h-0 min-w-0 flex-1 overflow-hidden">
	{#if !isMobile.current}
		<div class="w-56 shrink-0">{@render nav()}</div>
	{/if}
	<div class="flex min-w-0 flex-1 flex-col">
		{#if isMobile.current}
			<header class="flex h-12 shrink-0 items-center gap-1 border-b border-border px-2">
				<Button
					variant="ghost"
					size="icon"
					onclick={() => setPane('left')}
					aria-label="All settings"
				>
					<Menu class="h-5 w-5" />
				</Button>
				<span class="truncate text-sm font-semibold">{title}</span>
			</header>
		{/if}
		<main class="min-h-0 flex-1 overflow-y-auto">
			<div class="mx-auto p-4 pb-24 md:p-6 md:pb-24 {wide ? 'max-w-4xl' : 'max-w-2xl'}">
				{@render top?.()}
				{@render children()}
			</div>
		</main>
	</div>
</div>
