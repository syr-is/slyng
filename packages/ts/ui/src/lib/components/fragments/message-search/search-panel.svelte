<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { Button } from '@slyng/ui/button';
	import { Loader2, SlidersHorizontal, X } from '@lucide/svelte';
	import {
		closeSearch,
		getMessageSearch,
		MAX_ON_DEVICE,
		more,
		searchFor,
		type SearchMessage
	} from '@slyng/app-core/stores/message-search.svelte';
	import { countFilters } from '@slyng/app-core/utils/message-search';
	import type { MessageOrder } from '@slyng/types';
	import type { SearchChannel, SearchPerson } from './places';
	import SearchBox from './search-box.svelte';
	import SearchFilters from './search-filters.svelte';
	import SearchResult from './search-result.svelte';

	/** Beside the chat where there is room, and over all of it on a phone. */
	const {
		label,
		people,
		channels,
		encrypted = false,
		onOpen
	}: {
		label: string;
		people: SearchPerson[];
		/** Only in a server. */
		channels?: SearchChannel[];
		/** Encrypted messages are in here, which only this device can look through. */
		encrypted?: boolean;
		onOpen: (message: SearchMessage) => void;
	} = $props();

	const search = getMessageSearch();
	let input = $state<HTMLInputElement | null>(null);
	let choosing = $state(false);
	const chosen = $derived(countFilters(search.filters));
	const busy = $derived(search.searching || search.searchingDevice);
	const found = $derived(search.results.length + search.onDevice.length);

	// Coming back to results on a phone shouldn't bring up the keyboard.
	onMount(() => {
		const opener = document.activeElement;
		if (!search.searched) input?.focus();
		// Leaves the keyboard where it came from.
		return () => void tick().then(() => (opener as HTMLElement | null)?.focus?.());
	});

	const day = (iso: string) => new Date(iso).toLocaleDateString([], { dateStyle: 'medium' });
	const status = $derived.by(() => {
		if (!search.searched) return '';
		if (!found) return busy ? 'Searching…' : 'Nothing found';
		const count = `${found} ${found === 1 ? 'result' : 'results'}`;
		return busy || search.hasMore ? `${count} so far` : count;
	});
</script>

<svelte:window
	onkeydown={(event) => {
		// Dialogs, menus and pictures close themselves first.
		if (event.key !== 'Escape' || event.defaultPrevented) return;
		if ((event.target as Element | null)?.closest?.('[data-search-panel]')) closeSearch();
	}}
/>

{#snippet onServer()}
	{#each search.results as message (message.id)}
		<SearchResult {message} words={search.text} onOpen={() => onOpen(message)} />
	{/each}
{/snippet}
{#snippet fromDevice()}
	{#each search.onDevice as message (message.id)}
		<SearchResult {message} words={search.text} onOpen={() => onOpen(message)} />
	{/each}
{/snippet}

<section
	data-search-panel
	aria-label="Search"
	class="absolute inset-0 z-30 flex min-h-0 flex-col bg-background lg:static lg:w-96 lg:shrink-0 lg:border-l lg:border-border"
>
	<div class="shrink-0 space-y-2 border-b border-border p-2">
		<div class="flex items-start gap-1">
			<div class="min-w-0 flex-1">
				<SearchBox {label} {people} {channels} bind:input />
			</div>
			<Button variant="ghost" size="icon" aria-label="Close search" onclick={closeSearch}>
				<X class="h-4 w-4" />
			</Button>
		</div>
		<div class="flex items-center gap-2">
			<Button variant="outline" size="sm" onclick={() => (choosing = true)}>
				<SlidersHorizontal class="mr-1.5 h-3.5 w-3.5" />
				Filters{chosen ? ` (${chosen})` : ''}
			</Button>
			<select
				aria-label="Order"
				value={search.order}
				onchange={(event) => searchFor({ order: event.currentTarget.value as MessageOrder })}
				class="h-8 rounded-md border border-input bg-background px-2 text-sm"
			>
				<option value="newest">Newest first</option>
				<option value="oldest">Oldest first</option>
			</select>
			<span class="ml-auto truncate text-xs text-muted-foreground" aria-live="polite">{status}</span
			>
		</div>
	</div>

	<div class="min-h-0 flex-1 overflow-y-auto p-2">
		{#if !search.searched}
			<p class="px-2 py-8 text-center text-sm text-muted-foreground">
				{#if channels}
					Look for words, or parts of them, in every channel and thread that you can read. You can
					type filters too, such as from: or in: with a name.
				{:else if encrypted}
					Encrypted messages are searched on your device, so that can take a moment. The site
					searches messages from before you turned encryption on.
				{:else}
					Look for words, or parts of them, in this conversation.
				{/if}
			</p>
		{:else}
			{#if encrypted}
				<!-- Encryption can't be turned off, so all of one kind are newer than the other. -->
				<div class="flex flex-col {search.order === 'oldest' ? 'flex-col-reverse' : ''}">
					<div>
						{#if search.onDevice.length || search.searchingDevice}
							<h3 class="px-2 pt-2 text-xs font-medium text-muted-foreground">
								Encrypted, searched on this device
							</h3>
						{/if}
						<ul aria-label="Results">{@render fromDevice()}</ul>
						{#if search.searchingDevice}
							<p class="px-2 py-2 text-sm text-muted-foreground">Opening messages…</p>
						{:else if search.onDevice.length >= MAX_ON_DEVICE}
							<p class="px-2 py-2 text-sm text-muted-foreground">
								These are the newest {MAX_ON_DEVICE}. Add words to find older ones.
							</p>
						{/if}
					</div>
					{#if search.results.length}
						<div>
							<h3 class="px-2 pt-2 text-xs font-medium text-muted-foreground">
								Not encrypted, searched by the site
							</h3>
							<ul aria-label="Results that aren't encrypted">{@render onServer()}</ul>
						</div>
					{/if}
				</div>
			{:else}
				<ul aria-label="Results">{@render onServer()}</ul>
			{/if}

			{#if search.error}
				<div class="flex flex-col items-center gap-2 py-6 text-sm">
					<p class="text-destructive">{search.error}</p>
					<Button variant="outline" size="sm" onclick={more}>Try again</Button>
				</div>
			{:else if search.searching}
				<p class="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
					<Loader2 class="h-4 w-4 animate-spin motion-reduce:hidden" />
					{search.reached
						? `Searched ${search.order === 'newest' ? 'back' : 'up'} to ${day(search.reached)}…`
						: 'Searching…'}
				</p>
			{:else if search.hasMore}
				<div class="flex justify-center py-3">
					<Button variant="outline" size="sm" onclick={more}>Load more</Button>
				</div>
			{:else if !found && !busy}
				<div class="px-2 py-8 text-center text-sm">
					<p class="font-medium">Nothing found</p>
					<p class="mt-1 text-muted-foreground">Try fewer words or filters.</p>
				</div>
			{/if}
		{/if}
	</div>
</section>

{#if choosing}
	<SearchFilters
		filters={search.filters}
		{people}
		{channels}
		onApply={(filters) => searchFor({ filters })}
		onClose={() => (choosing = false)}
	/>
{/if}
