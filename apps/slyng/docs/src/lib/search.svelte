<script lang="ts">
	import { goto } from '$app/navigation';
	import MiniSearch from 'minisearch';

	interface Entry {
		id: string;
		href: string;
		page: string;
		heading: string;
		section: string;
		label: string;
		text: string;
	}

	let dialog: HTMLDialogElement;
	let index = $state<MiniSearch<Entry> | null>(null);
	let failed = $state(false);
	let query = $state('');
	let chosen = $state(0);

	const results = $derived(
		(index?.search(query) ?? []).slice(0, 12) as unknown as (Entry & { id: string })[]
	);

	export function show() {
		dialog.showModal();
		void load();
	}

	async function load() {
		if (index) return;
		failed = false;
		try {
			const entries = (await (await fetch('/search.json')).json()) as Entry[];
			const made = new MiniSearch<Entry>({
				fields: ['heading', 'page', 'text'],
				storeFields: ['href', 'page', 'heading', 'section', 'label'],
				searchOptions: {
					boost: { heading: 4, page: 3 },
					prefix: true,
					fuzzy: 0.15,
					combineWith: 'AND'
				}
			});
			made.addAll(entries);
			index = made;
		} catch {
			failed = true;
		}
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.key === 'ArrowDown') chosen = Math.min(chosen + 1, results.length - 1);
		else if (event.key === 'ArrowUp') chosen = Math.max(chosen - 1, 0);
		else if (event.key === 'Enter' && results[chosen]) void open(results[chosen].href);
		else return;
		event.preventDefault();
		dialog.querySelector(`#result-${chosen}`)?.scrollIntoView({ block: 'nearest' });
	}

	function open(href: string) {
		dialog.close();
		return goto(href);
	}
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog
	bind:this={dialog}
	aria-label="Search the docs"
	onclick={(event) => event.target === dialog && dialog.close()}
>
	<div class="inside">
		<input
			type="search"
			placeholder="Search the docs"
			autocomplete="off"
			role="combobox"
			aria-expanded={results.length > 0}
			aria-controls="results"
			aria-activedescendant={results.length ? `result-${chosen}` : undefined}
			bind:value={query}
			oninput={() => (chosen = 0)}
			{onkeydown}
		/>
		{#if failed}
			<p>The search couldn't be loaded. <button type="button" onclick={load}>Try again</button></p>
		{:else if query && index && !results.length}
			<p>Nothing found for "{query}".</p>
		{/if}
		<ul id="results" role="listbox" aria-label="Results">
			{#each results as result, i (result.id)}
				<li id="result-{i}" role="option" aria-selected={i === chosen}>
					<a
						href={result.href}
						tabindex="-1"
						onclick={() => dialog.close()}
						onpointermove={() => (chosen = i)}
					>
						<span>{result.heading || result.page}</span>
						<small>
							{result.section}{result.heading ? ` · ${result.page}` : ''}{result.label
								? ` · ${result.label}`
								: ''}
						</small>
					</a>
				</li>
			{/each}
		</ul>
	</div>
</dialog>

<style>
	dialog {
		width: min(40rem, calc(100vw - 2rem));
		max-height: min(34rem, calc(100dvh - 6rem));
		margin: 4rem auto auto;
		padding: 0;
		border: 1px solid var(--border);
		border-radius: calc(var(--radius) + 4px);
		background: var(--background);
		color: var(--foreground);
	}

	dialog::backdrop {
		background: oklch(0 0 0 / 45%);
	}

	.inside {
		padding: 0.75rem;
	}

	input {
		width: 100%;
		height: 2.9rem;
		padding: 0 0.9rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: none;
	}

	p {
		margin: 0;
		padding: 1rem 0.9rem 0.5rem;
		color: var(--muted-foreground);
	}

	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	li:first-child {
		margin-top: 0.5rem;
	}

	li a {
		display: block;
		padding: 0.55rem 0.9rem;
		border-radius: calc(var(--radius) - 2px);
		text-decoration: none;
	}

	li[aria-selected='true'] a {
		background: var(--muted);
	}

	small {
		display: block;
		color: var(--muted-foreground);
	}
</style>
