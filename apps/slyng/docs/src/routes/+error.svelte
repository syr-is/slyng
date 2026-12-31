<script lang="ts">
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>{page.status === 404 ? 'Page not found' : 'Something went wrong'} · Slyng docs</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<main id="content">
	<h1>{page.status === 404 ? "This page doesn't exist" : 'Something went wrong'}</h1>
	<p>
		It may have moved. Search for it, choose a page from the list, or <a href="/">start over</a>.
	</p>
</main>

<style>
	main {
		max-width: 46rem;
		padding: 4rem var(--gutter);
	}

	p {
		color: var(--muted-foreground);
	}
</style>
