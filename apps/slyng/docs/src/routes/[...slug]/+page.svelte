<script lang="ts">
	import { onMount, tick } from 'svelte';

	const SITE = 'https://docs.slyng.gg';

	let { data } = $props();
	let copied = $state(false);
	let active = $state('');
	let text: HTMLElement;

	const about = $derived(data.page);
	const title = $derived(about.slug ? `${about.title} · Slyng docs` : about.title);
	const markdown = $derived(`/${about.slug || 'index'}.md`);

	async function copyPage() {
		await navigator.clipboard.writeText(data.markdown);
		copied = true;
		setTimeout(() => (copied = false), 2000);
	}

	async function copyCode(event: MouseEvent) {
		const button = (event.target as HTMLElement).closest<HTMLElement>('[data-copy]');
		if (!button) return;
		await navigator.clipboard.writeText(button.parentElement!.querySelector('pre')!.innerText);
		button.textContent = 'Copied';
		setTimeout(() => (button.textContent = 'Copy'), 2000);
	}

	/** Only pages with a diagram load the library for them, which is big. */
	async function draw() {
		const diagrams = [...text.querySelectorAll<HTMLElement>('.mermaid')];
		if (!diagrams.length) return;
		const { default: mermaid } = await import('mermaid');
		const { theme } = document.documentElement.dataset;
		const dark = theme ? theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
		mermaid.initialize({
			startOnLoad: false,
			theme: dark ? 'dark' : 'neutral',
			fontFamily: 'Geist Variable, system-ui, sans-serif'
		});
		for (const diagram of diagrams) {
			diagram.dataset.source ??= diagram.textContent ?? '';
			diagram.textContent = diagram.dataset.source;
			delete diagram.dataset.processed;
		}
		await mermaid.run({ nodes: diagrams });
	}

	$effect(() => {
		void data.html;
		void tick().then(draw);
		const headings = [...text.querySelectorAll('h2, h3')];
		const seen = new IntersectionObserver(
			(changes) => {
				for (const { isIntersecting, target } of changes) if (isIntersecting) active = target.id;
			},
			{ rootMargin: '-70px 0px -70% 0px' }
		);
		for (const heading of headings) seen.observe(heading);
		return () => seen.disconnect();
	});

	onMount(() => {
		const redraw = () => void draw();
		addEventListener('themechange', redraw);
		return () => removeEventListener('themechange', redraw);
	});
</script>

<svelte:head>
	<title>{title}</title>
	<meta name="description" content={about.description} />
	<link rel="canonical" href="{SITE}/{about.slug}" />
	<link rel="alternate" type="text/markdown" href={markdown} title="This page as Markdown" />
	<meta property="og:type" content="article" />
	<meta property="og:url" content="{SITE}/{about.slug}" />
	<meta property="og:title" content={title} />
	<meta property="og:description" content={about.description} />
	<meta property="og:image" content="{SITE}/og.png" />
	<meta name="twitter:card" content="summary_large_image" />
</svelte:head>

<main id="content">
	<article>
		<div class="top">
			<h1>{about.title}</h1>
			<p class="lead">{about.description}</p>
			<div class="actions">
				<button type="button" onclick={copyPage}>{copied ? 'Copied' : 'Copy for AI'}</button>
				<a href={markdown} data-sveltekit-reload>Markdown</a>
				{#if about.spec}<span>Specification {about.spec}</span>{/if}
			</div>
			{#if about.status === 'planned'}
				<aside class="box planned">
					<p class="box-title">Planned for {about.since}, may change</p>
					<div>
						<p>
							This isn't built yet. The text shows where Slyng is going, so don't rely on it before
							{about.since} is out.
						</p>
					</div>
				</aside>
			{:else if about.status === 'draft'}
				<aside class="box draft">
					<p class="box-title">Draft, not scheduled</p>
					<div>
						<p>
							This is an idea that is still being worked out. Nobody is building it yet, no release
							is planned for it, and it may change completely.
						</p>
					</div>
				</aside>
			{/if}
		</div>
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div class="prose" bind:this={text} onclick={copyCode}>
			<!-- Our own files, and the renderer lets no HTML through. -->
			<!-- eslint-disable-next-line svelte/no-at-html-tags -->
			{@html data.html}
		</div>
		<footer>
			{#if data.previous}<a href={data.previous.href}><small>Before</small>{data.previous.title}</a>
			{/if}
			{#if data.next}<a class="next" href={data.next.href}><small>Next</small>{data.next.title}</a>
			{/if}
		</footer>
	</article>
	{#if data.headings.length > 1}
		<nav aria-label="On this page">
			<p>On this page</p>
			<ul>
				{#each data.headings as { id, text, level } (id)}
					<li class:deeper={level === 3}>
						<a href="#{id}" aria-current={active === id ? 'true' : undefined}>{text}</a>
					</li>
				{/each}
			</ul>
		</nav>
	{/if}
</main>

<style>
	main {
		display: grid;
		grid-template-columns: minmax(0, 46rem) 14rem;
		justify-content: center;
		gap: 3.5rem;
		padding: 2.75rem var(--gutter) 5rem;
	}

	article {
		min-width: 0;
	}

	h1 {
		font-size: clamp(1.9rem, 1.5rem + 1.5vw, 2.5rem);
		letter-spacing: -0.035em;
		line-height: 1.12;
	}

	.lead {
		margin: 0.8rem 0 0;
		color: var(--muted-foreground);
		font-size: 1.1rem;
		text-wrap: pretty;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem 1rem;
		margin-top: 1.1rem;
		color: var(--muted-foreground);
		font-size: 0.875rem;
	}

	.actions button {
		min-height: 2.1rem;
		padding: 0 0.8rem;
		border: 1px solid var(--border);
		border-radius: calc(var(--radius) - 2px);
		background: none;
		color: var(--foreground);
	}

	.top {
		margin-bottom: 2rem;
	}

	.top aside {
		margin-top: 1.5rem;
	}

	.top aside p {
		margin: 0;
	}

	footer {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 1rem;
		margin-top: 4rem;
	}

	footer a {
		padding: 0.8rem 1rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		font-weight: 500;
		text-decoration: none;
	}

	footer a:hover {
		background: var(--muted);
	}

	footer small {
		display: block;
		color: var(--muted-foreground);
		font-weight: 400;
	}

	.next {
		grid-column: 2;
		text-align: right;
	}

	main > nav {
		position: sticky;
		top: 6rem;
		align-self: start;
		max-height: calc(100dvh - 8rem);
		overflow-y: auto;
		font-size: 0.85rem;
	}

	main > nav p {
		margin: 0 0 0.5rem;
		font-weight: 600;
	}

	main > nav ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	main > nav a {
		display: block;
		padding: 0.2rem 0;
		color: var(--muted-foreground);
		text-decoration: none;
	}

	main > nav :is(a:hover, a[aria-current]) {
		color: var(--foreground);
	}

	.deeper {
		padding-left: 0.9rem;
	}

	@media (max-width: 1180px) {
		main {
			grid-template-columns: minmax(0, 46rem);
		}

		main > nav {
			display: none;
		}
	}

	@media (max-width: 860px) {
		main {
			padding-top: 1.75rem;
		}
	}
</style>
