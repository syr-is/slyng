<script lang="ts" module>
	import type { CommandValue } from '@slyng/types';

	export interface PickerItem {
		value: CommandValue;
		label: string;
		avatarUrl?: string;
		color?: string | null;
	}
	/** Names of what was picked, for when a command is filled in again. */
	const names = new Map<CommandValue, string>();
</script>

<script lang="ts">
	import { autoUpdate, computePosition, flip, offset, shift, size } from '@floating-ui/dom';
	import { onDestroy, untrack } from 'svelte';
	import * as Avatar from '@slyng/ui/avatar';
	import { Input } from '@slyng/ui/input';

	let {
		id,
		value = $bindable(),
		search,
		free = false,
		delay = 0,
		invalid = false,
		describedby
	}: {
		id: string;
		value: CommandValue | undefined;
		/** What to offer for the text so far. */
		search: (text: string) => PickerItem[] | Promise<PickerItem[]>;
		/** What was typed counts too, not only what was picked. */
		free?: boolean;
		/** Wait this long after the last key before asking. */
		delay?: number;
		invalid?: boolean;
		describedby?: string;
	} = $props();

	let text = $state(
		untrack(() => (value === undefined ? '' : (names.get(value) ?? (free ? String(value) : ''))))
	);
	let items = $state<PickerItem[]>([]);
	let index = $state(0);
	let open = $state(false);
	let status = $state<'loading' | 'ready' | 'failed'>('ready');
	let input = $state<HTMLInputElement | null>(null);
	let list = $state<HTMLDivElement>();

	let latest = 0;
	let timer: ReturnType<typeof setTimeout>;
	function ask() {
		const mine = ++latest;
		clearTimeout(timer);
		open = true;
		status = 'loading';
		timer = setTimeout(async () => {
			const found = await Promise.resolve(search(text)).catch(() => null);
			// Something else was typed since.
			if (mine !== latest) return;
			items = found ?? [];
			index = 0;
			status = found ? 'ready' : 'failed';
		}, delay);
	}
	function close() {
		latest++;
		clearTimeout(timer);
		open = false;
		items = [];
	}
	onDestroy(close);

	function oninput() {
		value = free && text.trim() ? text : undefined;
		ask();
	}
	function pick(item: PickerItem) {
		names.set(item.value, item.label);
		value = item.value;
		text = item.label;
		close();
	}
	function onblur() {
		close();
		if (!free && value === undefined) text = '';
	}
	function onkeydown(e: KeyboardEvent) {
		if (e.isComposing) return;
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			if (!open) return ask();
			const step = e.key === 'ArrowDown' ? 1 : -1;
			if (items.length) index = (index + step + items.length) % items.length;
		} else if (e.key === 'Escape' && open) {
			e.preventDefault();
			e.stopPropagation();
			close();
		} else if (e.key === 'Enter' && open && items.length) {
			e.preventDefault();
			pick(items[index]);
		} else if (e.key === 'Enter' && !free && text && value === undefined) {
			e.preventDefault();
		}
	}

	$effect(() => {
		if (!open || !input || !list) return;
		// Above the whole field, so its name stays in sight.
		const anchor = input.closest('[data-field]') ?? input;
		const popup = list;
		return autoUpdate(anchor, popup, async () => {
			const { x, y } = await computePosition(anchor, popup, {
				strategy: 'fixed',
				placement: 'top-start',
				middleware: [
					offset(4),
					flip(),
					shift({ padding: 8 }),
					size({
						apply: ({ rects }) => void (popup.style.width = `${rects.reference.width}px`)
					})
				]
			});
			popup.style.left = `${x}px`;
			popup.style.top = `${y}px`;
		});
	});
	$effect(() => {
		if (open)
			list?.querySelector(`#${CSS.escape(`${id}-${index}`)}`)?.scrollIntoView({ block: 'nearest' });
	});
</script>

<Input
	{id}
	bind:ref={input}
	bind:value={text}
	role="combobox"
	autocomplete="off"
	aria-autocomplete="list"
	aria-expanded={open}
	aria-controls="{id}-list"
	aria-activedescendant={open && items.length ? `${id}-${index}` : undefined}
	aria-invalid={invalid ? 'true' : undefined}
	aria-describedby={describedby}
	onfocus={() => value === undefined && ask()}
	{oninput}
	{onblur}
	{onkeydown}
/>
{#if open && (items.length || status !== 'ready' || !free)}
	<div
		bind:this={list}
		id="{id}-list"
		role="listbox"
		class="fixed top-0 left-0 z-50 max-h-52 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
	>
		{#each items as item, i (i)}
			<button
				type="button"
				role="option"
				tabindex="-1"
				id="{id}-{i}"
				aria-selected={i === index}
				class="flex min-h-11 w-full items-center gap-2 rounded px-2 py-1 text-left text-sm sm:min-h-8 {i ===
				index
					? 'bg-accent text-accent-foreground'
					: ''}"
				onmousedown={(e) => e.preventDefault()}
				onclick={() => pick(item)}
				onmousemove={() => (index = i)}
			>
				{#if item.avatarUrl !== undefined}
					<Avatar.Root class="h-5 w-5 shrink-0">
						{#if item.avatarUrl}<Avatar.Image src={item.avatarUrl} alt="" />{/if}
						<Avatar.Fallback class="text-[9px]">
							{item.label.slice(0, 2).toUpperCase()}
						</Avatar.Fallback>
					</Avatar.Root>
				{:else if item.color !== undefined}
					<span
						class="h-2.5 w-2.5 shrink-0 rounded-full bg-muted-foreground"
						style={item.color ? `background-color: ${item.color}` : ''}
						aria-hidden="true"
					></span>
				{/if}
				<span class="truncate">{item.label}</span>
			</button>
		{:else}
			<p class="px-2 py-1.5 text-sm text-muted-foreground" role="status">
				{status === 'loading'
					? 'Looking…'
					: status === 'failed'
						? "The bot didn't respond"
						: 'Nothing found'}
			</p>
		{/each}
	</div>
{/if}
