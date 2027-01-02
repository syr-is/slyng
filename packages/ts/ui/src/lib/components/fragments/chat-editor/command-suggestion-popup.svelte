<script lang="ts">
	import * as Avatar from '@slyng/ui/avatar';
	import * as Tooltip from '@slyng/ui/tooltip';
	import { proxied } from '@slyng/app-core/utils/proxy';
	import type { CommandSuggestion } from './command-suggestion.svelte.js';

	const { suggestion }: { suggestion: CommandSuggestion } = $props();

	type Bot = CommandSuggestion['bots'][number];

	const bots = $derived(suggestion.bots);
	const several = $derived(bots.length > 1);
	const chosen = $derived(bots.find((b) => b.did === suggestion.bot));
	/** Whose commands these are, when they're all from one. */
	const only = $derived(chosen ?? (several ? undefined : bots[0]));
	const total = $derived(bots.reduce((sum, b) => sum + b.count, 0));
	const elsewhere = $derived(bots.filter((b) => suggestion.elsewhere.includes(b.did)));

	const commands = (count: number) => `${count} ${count === 1 ? 'command' : 'commands'}`;
	const nothing = $derived.by(() => {
		if (suggestion.nothing === 'no-commands') return 'No bot here has commands yet';
		if (chosen && elsewhere.length) return `${chosen.name} has no command by that name`;
		return 'No command by that name';
	});
	const others = $derived(
		elsewhere.length === 1 ? `${elsewhere[0].name} does` : `${elsewhere.length} other bots do`
	);

	/** For screen readers: whose commands, how many, and which keys do what. */
	const spoken = $derived.by(() => {
		if (!suggestion.open) return '';
		const shown = suggestion.items.length;
		const all = chosen?.count ?? total;
		const said = [several ? `${chosen?.name ?? 'All bots'}, ${commands(all)}.` : ''];
		if (!shown) said.push(`${nothing}.`, elsewhere.length ? `${others}.` : '');
		else {
			if (!several) said.push(`${commands(shown)}.`);
			else if (shown !== all) said.push(`${shown} shown.`);
			said.push('Arrow keys to choose, Enter to use.');
		}
		if (several) said.push('Alt with up or down arrow to switch between bots.');
		return said.filter(Boolean).join(' ');
	});

	let list = $state<HTMLDivElement>();
	let sidebar = $state<HTMLDivElement>();
	$effect(() => {
		// Another list can have the same place highlighted, and still has to scroll there.
		void suggestion.items;
		const id = suggestion.activeId;
		if (id) list?.querySelector(`#${CSS.escape(id)}`)?.scrollIntoView({ block: 'nearest' });
	});
	$effect(() => {
		void suggestion.bot;
		sidebar
			?.querySelector('[aria-pressed="true"]')
			?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	});

	function onscroll() {
		if (list && list.scrollHeight - list.scrollTop - list.clientHeight < 400) suggestion.drawMore();
	}
</script>

{#snippet picture(bot: Bot, size: string)}
	<Avatar.Root class="{size} shrink-0" aria-hidden="true">
		{#if bot.avatar}
			<Avatar.Image src={proxied(bot.avatar)} alt="" />
		{/if}
		<Avatar.Fallback class="text-[9px]">{bot.name.slice(0, 2).toUpperCase()}</Avatar.Fallback>
	</Avatar.Root>
{/snippet}

{#snippet choice(bot: Bot | null)}
	{@const pressed = suggestion.bot === (bot?.did ?? null)}
	<Tooltip.Root>
		<Tooltip.Trigger>
			{#snippet child({ props })}
				<!-- The editor keeps the focus; Alt with up or down does the same from there. -->
				<button
					{...props}
					type="button"
					tabindex="-1"
					aria-pressed={pressed}
					aria-label="{bot?.name ?? 'All bots'}, {commands(bot?.count ?? total)}"
					class="flex size-11 shrink-0 items-center justify-center rounded-xl transition-colors {pressed
						? 'bg-accent text-accent-foreground ring-2 ring-primary/60 ring-inset'
						: 'text-muted-foreground hover:bg-accent/60'}"
					onmousedown={(e) => e.preventDefault()}
					onclick={() => suggestion.choose(bot?.did ?? null)}
				>
					{#if bot}
						{@render picture(bot, 'size-7')}
					{:else}
						<span class="text-xs font-semibold">All</span>
					{/if}
				</button>
			{/snippet}
		</Tooltip.Trigger>
		<Tooltip.Content side="top">{bot?.name ?? 'All bots'}</Tooltip.Content>
	</Tooltip.Root>
{/snippet}

<p class="sr-only" role="status">{spoken}</p>
{#if suggestion.open}
	<div class="@container absolute inset-x-2 bottom-full z-50 mb-1 sm:inset-x-4">
		<!-- With a sidebar the height stays, so the pictures don't move while someone types. -->
		<div
			class="flex flex-col overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-md @md:flex-row {several
				? 'h-[min(20rem,40dvh)]'
				: 'max-h-[min(20rem,40dvh)]'}"
		>
			{#if several}
				<div
					bind:this={sidebar}
					role="group"
					aria-label="Bots"
					class="flex shrink-0 gap-1 overflow-auto border-b bg-muted/30 p-1.5 @md:flex-col @md:border-r @md:border-b-0"
				>
					{@render choice(null)}
					{#each bots as bot (bot.did)}
						{@render choice(bot)}
					{/each}
				</div>
			{/if}
			<div class="flex min-h-0 min-w-0 flex-1 flex-col">
				{#if only}
					<div
						class="flex shrink-0 items-center gap-2 px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground"
						aria-hidden="true"
					>
						{@render picture(only, 'size-5')}
						<span class="truncate">{only.name}</span>
						{#if several}
							<span class="ml-auto shrink-0 font-normal">{commands(only.count)}</span>
						{/if}
					</div>
				{/if}
				{#if suggestion.items.length}
					<div
						bind:this={list}
						id={suggestion.id}
						role="listbox"
						aria-label={only ? `Commands of ${only.name}` : 'Commands'}
						class="min-h-0 flex-1 overflow-y-auto p-1"
						{onscroll}
					>
						{#each suggestion.drawn as match, index (match.entry.key)}
							{@const active = index === suggestion.index}
							{@const bot = only ? undefined : bots.find((b) => b.did === match.entry.bot_did)}
							<!-- The editor keeps the focus and handles the keys. -->
							<button
								type="button"
								role="option"
								tabindex="-1"
								id={suggestion.optionId(index)}
								aria-selected={active}
								aria-posinset={index + 1}
								aria-setsize={suggestion.items.length}
								class="flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-1 text-left @md:min-h-9 {active
									? 'bg-accent text-accent-foreground'
									: ''}"
								onmousedown={(e) => e.preventDefault()}
								onclick={() => suggestion.pick(match)}
								onmousemove={() => suggestion.highlight(index)}
							>
								{#if bot}{@render picture(bot, 'size-5')}{/if}
								<span class="flex min-w-0 flex-1 flex-col @md:flex-row @md:items-center @md:gap-3">
									<span class="max-w-full shrink-0 truncate text-sm font-medium">
										/{match.entry.name}
									</span>
									<span class="max-w-full min-w-0 truncate text-xs text-muted-foreground">
										{match.entry.description}
									</span>
								</span>
								{#if bot}
									<span class="max-w-[14ch] shrink-0 truncate text-xs text-muted-foreground">
										{bot.name}
									</span>
								{/if}
							</button>
						{/each}
					</div>
				{:else}
					<div
						class="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-3 text-center text-sm text-muted-foreground"
					>
						<p class="max-w-full break-words">{nothing}</p>
						{#if elsewhere.length}
							<button
								type="button"
								tabindex="-1"
								class="flex min-h-9 max-w-full items-center gap-2 rounded-lg bg-accent px-3 py-1 font-medium text-accent-foreground hover:bg-accent/80 tap:min-h-11"
								onmousedown={(e) => e.preventDefault()}
								onclick={() => suggestion.choose(elsewhere.length === 1 ? elsewhere[0].did : null)}
							>
								{#if elsewhere.length === 1}
									{@render picture(elsewhere[0], 'size-5')}
									<span class="truncate">Switch to {elsewhere[0].name}</span>
								{:else}
									Show all bots
								{/if}
							</button>
						{/if}
					</div>
				{/if}
			</div>
		</div>
	</div>
{/if}
