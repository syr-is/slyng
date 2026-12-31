<script lang="ts">
	import { AtSign, Calendar, Hash, Paperclip, Pin, Search, User, X } from '@lucide/svelte';
	import { getMessageSearch, searchFor } from '@slyng/app-core/stores/message-search.svelte';
	import { CONTENT_KINDS, type ContentKind, type MessageFilters } from '@slyng/types';
	import { KIND_LABELS, type SearchChannel, type SearchPerson } from './places';

	/** Words to look for, with filters that can be typed as well: `from:`, `in:` and so on. */
	let {
		label,
		people,
		channels,
		input = $bindable(null)
	}: {
		label: string;
		people: SearchPerson[];
		/** Only in a server. */
		channels?: SearchChannel[];
		input?: HTMLInputElement | null;
	} = $props();

	const search = getMessageSearch();

	type Key = 'from' | 'mentions' | 'in' | 'has' | 'before' | 'after' | 'pinned';
	const ALL: { key: Key; icon: typeof User; title: string }[] = [
		{ key: 'from', icon: User, title: 'From a person' },
		{ key: 'mentions', icon: AtSign, title: 'Mentions a person' },
		{ key: 'in', icon: Hash, title: 'In a channel' },
		{ key: 'has', icon: Paperclip, title: 'Has a picture, file, link…' },
		{ key: 'after', icon: Calendar, title: 'From this day on' },
		{ key: 'before', icon: Calendar, title: 'Up to this day' },
		{ key: 'pinned', icon: Pin, title: 'Pinned' }
	];
	const keys = $derived(
		ALL.filter((f) => channels || !['in', 'mentions', 'pinned'].includes(f.key))
	);

	const TOKEN = /(?:^|\s)(from|mentions|in|has|before|after|pinned):(\S*)$/i;
	const WORD = /(\S*)$/;

	let text = $state(search.text);
	let focused = $state(false);
	let dismissed = $state(false);
	/** Nothing is chosen until you go there with the arrows, so Enter searches. */
	let active = $state(-1);
	let timer: ReturnType<typeof setTimeout> | undefined;

	const token = $derived.by(() => {
		const [, key, partial] = TOKEN.exec(text) ?? [];
		return key && keys.some((f) => f.key === key.toLowerCase())
			? { key: key.toLowerCase() as Key, partial: partial.toLowerCase() }
			: null;
	});
	const words = $derived(token ? text.replace(TOKEN, '') : text);

	interface Suggestion {
		id: string;
		label: string;
		hint?: string;
		icon?: typeof User;
		pick: () => void;
	}

	const set = (filters: Partial<MessageFilters>) =>
		searchFor({ text: words, filters: { ...search.filters, ...filters } });
	/** Takes the typed filter out of the text and applies it. */
	function use(filters: Partial<MessageFilters>) {
		text = words;
		set(filters);
		input?.focus();
	}
	const plus = <T,>(list: T[], item: T) => (list.includes(item) ? list : [...list, item]);

	const suggestions = $derived.by<Suggestion[]>(() => {
		const { filters } = search;
		if (!token) {
			const typed = (WORD.exec(text)?.[1] ?? '').toLowerCase();
			// An empty box would cover the results with a list nobody asked for.
			if (!typed) return [];
			return keys
				.filter((f) => f.key.startsWith(typed))
				.map(({ key, icon, title }) => ({
					id: key,
					label: title,
					hint: `${key}:`,
					icon,
					pick: () => {
						text = text.replace(WORD, '');
						if (key === 'pinned') use({ pinned: true });
						else text += `${key}:`;
						input?.focus();
					}
				}));
		}
		const { key, partial } = token;
		if (key === 'from' || key === 'mentions') {
			const field = key === 'from' ? 'senders' : 'mentions';
			return people
				.filter((p) => p.name.toLowerCase().includes(partial) || p.did.includes(partial))
				.slice(0, 8)
				.map(({ did, name }) => ({
					id: did,
					label: name,
					icon: User,
					pick: () => use({ [field]: plus(filters[field], did) })
				}));
		}
		if (key === 'in') {
			return (channels ?? [])
				.filter((c) => c.name.toLowerCase().includes(partial))
				.slice(0, 8)
				.map(({ id, name }) => ({
					id,
					label: name,
					icon: Hash,
					pick: () => use({ channels: plus(filters.channels, id) })
				}));
		}
		if (key === 'has') {
			return CONTENT_KINDS.filter((kind) => kind.startsWith(partial)).map((kind) => ({
				id: kind,
				label: KIND_LABELS[kind],
				icon: Paperclip,
				pick: () => use({ has: plus(filters.has, kind) })
			}));
		}
		if (key === 'pinned') {
			return [{ id: 'pinned', label: 'Pinned', icon: Pin, pick: () => use({ pinned: true }) }];
		}
		return [];
	});
	const dateKey = $derived(token?.key === 'before' || token?.key === 'after' ? token.key : null);
	const showList = $derived(focused && !dismissed && (!!suggestions.length || !!dateKey));

	const nameOf = (did: string) =>
		did === 'everyone' ? 'everyone' : (people.find((p) => p.did === did)?.name ?? 'Unknown');
	const chips = $derived.by(() => {
		const f = search.filters;
		const without = <T,>(list: T[], item: T) => list.filter((other) => other !== item);
		const list = <K extends 'senders' | 'mentions' | 'channels'>(
			field: K,
			name: (id: string) => string
		) =>
			f[field].map((id) => ({
				id: field + id,
				label: name(id),
				remove: () => set({ [field]: without(f[field], id) })
			}));
		return [
			...list('senders', (did) => `From ${nameOf(did)}`),
			...list('mentions', (did) => `Mentions ${nameOf(did)}`),
			...list('channels', (id) => `In ${channels?.find((c) => c.id === id)?.name ?? 'a channel'}`),
			...f.has.map((kind: ContentKind) => ({
				id: kind,
				label: KIND_LABELS[kind],
				remove: () => set({ has: without(f.has, kind) })
			})),
			...(f.author === 'anyone'
				? []
				: [
						{
							id: 'author',
							label: f.author === 'bots' ? 'By bots' : 'By people',
							remove: () => set({ author: 'anyone' })
						}
					]),
			...(f.pinned
				? [{ id: 'pinned', label: 'Pinned', remove: () => set({ pinned: false }) }]
				: []),
			...(f.since
				? [{ id: 'since', label: `From ${f.since}`, remove: () => set({ since: '' }) }]
				: []),
			...(f.until
				? [{ id: 'until', label: `Up to ${f.until}`, remove: () => set({ until: '' }) }]
				: [])
		];
	});

	function typed() {
		dismissed = false;
		active = token ? 0 : -1;
		clearTimeout(timer);
		if (words.trim() !== search.text.trim()) timer = setTimeout(searchNow, 400);
	}
	function searchNow() {
		clearTimeout(timer);
		if (words.trim() !== search.text.trim()) searchFor({ text: words });
	}

	function onkeydown(event: KeyboardEvent) {
		const { key } = event;
		if (showList && suggestions.length && (key === 'ArrowDown' || key === 'ArrowUp')) {
			event.preventDefault();
			const step = key === 'ArrowDown' ? 1 : -1;
			active =
				(Math.max(active, step > 0 ? -1 : 0) + step + suggestions.length) % suggestions.length;
		} else if (key === 'Enter') {
			event.preventDefault();
			const chosen = showList ? suggestions[active] : undefined;
			if (chosen) return chosen.pick();
			dismissed = true;
			searchNow();
		} else if (key === 'Escape' && showList && (text || active >= 0)) {
			// The next one closes the search.
			event.stopPropagation();
			dismissed = true;
		} else if (key === 'Backspace' && !text) {
			chips.at(-1)?.remove();
		}
	}
</script>

<div
	class="relative"
	onfocusin={() => (focused = true)}
	onfocusout={(event) => {
		if (!event.currentTarget.contains(event.relatedTarget as Node | null)) focused = false;
	}}
>
	<div
		class="flex flex-wrap items-center gap-1 rounded-md border border-input bg-background px-2 py-1.5 focus-within:ring-1 focus-within:ring-ring"
	>
		<Search class="h-4 w-4 shrink-0 text-muted-foreground" />
		{#each chips as chip (chip.id)}
			<span
				class="inline-flex min-w-0 max-w-full items-center gap-1 rounded bg-primary/10 py-0.5 pr-0.5 pl-1.5 text-xs font-medium text-primary"
			>
				<span class="truncate">{chip.label}</span>
				<button
					type="button"
					class="rounded p-1 text-primary/70 hover:text-primary"
					aria-label="Remove filter: {chip.label}"
					onclick={() => {
						chip.remove();
						input?.focus();
					}}
				>
					<X class="h-3 w-3" />
				</button>
			</span>
		{/each}
		<input
			bind:this={input}
			bind:value={text}
			oninput={typed}
			{onkeydown}
			type="text"
			role="combobox"
			aria-expanded={showList}
			aria-controls="search-suggestions"
			aria-activedescendant={showList && active >= 0 ? `search-suggestion-${active}` : undefined}
			aria-label={label}
			placeholder={chips.length ? 'Add words' : 'Search'}
			class="h-7 min-w-24 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground max-md:text-base"
			autocomplete="off"
			spellcheck="false"
			enterkeyhint="search"
		/>
	</div>

	{#if showList}
		<div
			id="search-suggestions"
			role="listbox"
			aria-label="Filters"
			class="absolute inset-x-0 top-full z-50 mt-1 max-h-72 overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md"
		>
			{#if dateKey}
				<label class="block p-2 text-xs text-muted-foreground">
					{dateKey === 'before' ? 'Up to this day' : 'From this day on'}
					<input
						type="date"
						class="mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm text-foreground outline-none [color-scheme:light] focus:ring-1 focus:ring-ring dark:[color-scheme:dark]"
						onchange={(event) => {
							const day = event.currentTarget.value;
							if (day) use(dateKey === 'before' ? { until: day } : { since: day });
						}}
					/>
				</label>
			{/if}
			{#each suggestions as item, i (item.id)}
				{@const Icon = item.icon}
				<button
					id="search-suggestion-{i}"
					type="button"
					role="option"
					tabindex="-1"
					aria-selected={i === active}
					onmouseenter={() => (active = i)}
					onclick={item.pick}
					class="flex w-full items-center gap-2.5 rounded px-2 py-2 text-left text-sm {i === active
						? 'bg-accent text-accent-foreground'
						: ''}"
				>
					{#if Icon}<Icon class="h-4 w-4 shrink-0 text-muted-foreground" />{/if}
					<span class="min-w-0 flex-1 truncate">{item.label}</span>
					{#if item.hint}<span class="text-xs text-muted-foreground">{item.hint}</span>{/if}
				</button>
			{/each}
		</div>
	{/if}
</div>
