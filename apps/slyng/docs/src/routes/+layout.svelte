<script lang="ts">
	import '@fontsource-variable/geist';
	import '@fontsource-variable/geist-mono';
	import '../app.css';
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import Search from '$lib/search.svelte';

	let { data, children } = $props();
	let menuOpen = $state(false);
	let search: Search;

	afterNavigate(() => (menuOpen = false));

	function switchTheme() {
		const root = document.documentElement;
		const dark = root.dataset.theme
			? root.dataset.theme === 'dark'
			: matchMedia('(prefers-color-scheme: dark)').matches;
		root.dataset.theme = dark ? 'light' : 'dark';
		localStorage.setItem('theme', root.dataset.theme);
		dispatchEvent(new Event('themechange'));
	}

	function onkeydown(event: KeyboardEvent) {
		const typing = (event.target as HTMLElement).closest('input, textarea');
		if ((event.key === 'k' && (event.metaKey || event.ctrlKey)) || (event.key === '/' && !typing)) {
			event.preventDefault();
			search.show();
		}
		if (event.key === 'Escape') menuOpen = false;
	}
</script>

<svelte:window {onkeydown} />

<a class="skip" href="#content">Skip to the text</a>

<header>
	<button
		class="menu"
		type="button"
		aria-expanded={menuOpen}
		aria-controls="pages"
		onclick={() => (menuOpen = !menuOpen)}
	>
		Menu
	</button>
	<a class="wordmark" href="/">Slyng <span>Docs</span></a>
	<button class="search" type="button" onclick={() => search.show()}>
		Search <kbd>/</kbd>
	</button>
	<nav aria-label="Slyng">
		<a href="https://app.slyng.gg">Open Slyng</a>
		<a href="https://github.com/syr-is/slyng">GitHub</a>
	</nav>
	<button class="theme" type="button" aria-label="Light or dark" onclick={switchTheme}>
		<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
			<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2" />
			<path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" />
		</svg>
	</button>
</header>

<Search bind:this={search} />

<div class="columns">
	<nav id="pages" class:open={menuOpen} aria-label="Pages">
		{#each data.sections as section (section.title)}
			<p>{section.title}</p>
			<ul>
				{#each section.pages as { href, title, planned } (href)}
					<li>
						<a {href} aria-current={page.url.pathname === href ? 'page' : undefined}>
							<span>{title}</span>
							{#if planned}<small>Planned</small>{/if}
						</a>
					</li>
				{/each}
			</ul>
		{/each}
		<p class="release">For Slyng {data.release}</p>
	</nav>
	{@render children()}
</div>

<style>
	.skip {
		position: fixed;
		top: -4rem;
		left: 1rem;
		z-index: 30;
		padding: 0.5rem 1rem;
		background: var(--background);
	}

	.skip:focus {
		top: 0.75rem;
	}

	header {
		position: sticky;
		top: 0;
		z-index: 20;
		display: flex;
		align-items: center;
		gap: 1rem;
		height: 3.75rem;
		padding: 0 1.25rem;
		border-bottom: 1px solid var(--border);
		background: var(--background);
	}

	.wordmark {
		font-weight: 650;
		letter-spacing: -0.03em;
		font-size: 1.125rem;
		text-decoration: none;
	}

	.wordmark span {
		color: var(--muted-foreground);
		font-weight: 450;
	}

	header button {
		display: inline-flex;
		align-items: center;
		gap: 0.6rem;
		min-height: 2.25rem;
		padding: 0 0.8rem;
		border: 1px solid var(--border);
		border-radius: calc(var(--radius) - 2px);
		background: none;
		font-size: 0.9rem;
	}

	.search {
		margin-left: auto;
		color: var(--muted-foreground);
	}

	kbd {
		padding: 0 0.4rem;
		border-radius: 0.3rem;
		background: var(--muted);
		font-family: var(--mono);
		font-size: 0.8rem;
	}

	header nav {
		display: flex;
		gap: 1.25rem;
		font-size: 0.9rem;
	}

	header nav a {
		text-decoration: none;
	}

	header nav a:hover {
		text-decoration: underline;
	}

	.theme {
		padding: 0 0.55rem;
	}

	.menu {
		display: none;
	}

	.columns {
		display: grid;
		grid-template-columns: 17rem minmax(0, 1fr);
		max-width: 88rem;
		margin: 0 auto;
	}

	#pages {
		position: sticky;
		top: 3.75rem;
		height: calc(100dvh - 3.75rem);
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 1.5rem 0.75rem 3rem 1.25rem;
		border-right: 1px solid var(--border);
		font-size: 0.9rem;
	}

	#pages p {
		margin: 1.5rem 0 0.35rem;
		padding: 0 0.6rem;
		font-weight: 600;
	}

	#pages p:first-child {
		margin-top: 0;
	}

	#pages .release {
		color: var(--muted-foreground);
		font-weight: 400;
	}

	#pages ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	#pages a {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.3rem 0.6rem;
		border-radius: calc(var(--radius) - 4px);
		color: var(--muted-foreground);
		text-decoration: none;
	}

	#pages a:hover {
		color: var(--foreground);
	}

	#pages a[aria-current] {
		background: var(--muted);
		color: var(--foreground);
		font-weight: 500;
	}

	small {
		color: var(--amber);
		font-size: 0.75rem;
	}

	@media (max-width: 860px) {
		header {
			gap: 0.6rem;
			padding: 0 0.9rem;
		}

		.menu {
			display: inline-flex;
		}

		header nav,
		kbd {
			display: none;
		}

		.columns {
			grid-template-columns: minmax(0, 1fr);
		}

		#pages {
			position: fixed;
			inset: 3.75rem 0 0;
			z-index: 10;
			display: none;
			height: auto;
			border: 0;
			background: var(--background);
			font-size: 1rem;
		}

		#pages.open {
			display: block;
		}

		#pages a {
			padding-block: 0.6rem;
		}
	}
</style>
